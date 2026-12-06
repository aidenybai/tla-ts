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

  it("stops where no tsx package resolves, with no tsx of its own", () => {
    const directory = realpathSync(copyFixtures("passing"));
    writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
    writeFileSync(join(directory, "main.ts"), "const two: number = 2;\nconsole.log(two);\n");
    expect(runTsx(directory, "main.ts").stderr).toContain("ERR_MODULE_NOT_FOUND");
    const result = runCli(directory, ["-runtime", "tsx", "main.ts"]);
    expect(`${result.stdout}${result.stderr}`).toContain(
      `tla-ts can't run a program as tsx runs it, as no tsx package resolves from ${directory}`,
    );
    expect(result.status).not.toBe(0);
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

describe("the CLI with -runtime tsx on a file that tsx compiles to CommonJS", () => {
  const getFiles = (bound: number) => ({
    "package.json": "{}\n",
    "helper.ts": "export const twice = (f: (n: 0 | 1) => 0 | 1) => f(f(0));\n",
    "main.ts": `import { twice } from "./helper";\nexport const apply = (f: (n: 0 | 1) => 0 | 1) => {\n  const result = twice(f);\n  if (result > ${bound}) throw new RangeError("one");\n  return result;\n};\n`,
    "call.ts": 'import { apply } from "./main";\napply(() => 1);\n',
  });

  it("calls an export with each callback", () => {
    const directory = writeProject(getFiles(1));
    expect(runTsx(directory, "call.ts").status).toBe(0);
    const result = runCli(directory, ["-runtime", "tsx", "main.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls apply with callbacks as tables of their first argument",
    );
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
  });

  it("calls an export with a value that a function of another file constructs", () => {
    const directory = writeProject({
      "package.json": "{}\n",
      "ord.ts":
        'export interface Ord<A> {\n  readonly compare: (first: A, second: A) => -1 | 0 | 1;\n}\nexport const fromCompare = <A>(compare: Ord<A>["compare"]): Ord<A> => ({\n  compare: (first, second) => (first === second ? 0 : compare(first, second)),\n});\nexport const min =\n  <A>(O: Ord<A>) =>\n  (first: A, second: A): A =>\n    O.compare(first, second) < 1 ? first : second;\n',
      "main.ts":
        'import { min, Ord } from "./ord";\nexport const getMin = <A>(O: Ord<A>) => ({ meet: min(O) });\n',
    });
    const result = runCli(directory, ["-runtime", "tsx", "main.ts"]);
    expect(result.stdout).toContain('Ord<A> := import("./ord.ts").fromCompare(compare)');
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
  });

  it("reports the callback with which an export throws", () => {
    const directory = writeProject(getFiles(0));
    expect(runTsx(directory, "call.ts").stderr).toContain("RangeError: one");
    const result = runCli(directory, ["-runtime", "tsx", "-strictThrows", "main.ts"]);
    expect(result.stdout).toContain('"apply throws: one"');
    expect(result.status).not.toBe(0);
  });

  it.each([
    [
      "an export of a function that another file defines",
      'import { twice } from "./helper";\nexport const again: (f: (n: 0 | 1) => 0 | 1) => 0 | 1 = twice;\n',
      "tla-ts can't find the scope that tsx's CommonJS loader gives main.ts, which exports no function that it defines",
    ],
    [
      "a default export, which tsx's CommonJS loader binds to a name of its own",
      "export const one = (n: 0 | 1) => n;\nexport default (n: 0 | 1) => n;\n",
      "tla-ts can't call default in main.ts, which tsx's CommonJS loader binds to no name of its own",
    ],
  ])("stops at %s", (_value, text, stop) => {
    const directory = writeProject({ ...getFiles(1), "main.ts": text });
    const result = runCli(directory, ["-runtime", "tsx", "main.ts"]);
    expect(`${result.stdout}${result.stderr}`).toContain(stop);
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

describe("the CLI on a program that Node can't load, whose tsconfig.json resolves modules as Node doesn't", () => {
  const BUNDLER = '{ "compilerOptions": { "module": "esnext", "moduleResolution": "bundler" } }\n';

  describe.each([
    [
      "an import without an extension",
      '"moduleResolution": "bundler"',
      2,
      (expected: number) => ({
        "tsconfig.json": BUNDLER,
        "helper.ts": "export const two: number = 2;\n",
        "main.ts": `import { two } from "./helper";\nif (two !== ${expected}) throw new RangeError("two " + two);\n`,
      }),
    ],
    [
      "a directory import in a project that preserves its modules for a bundler",
      '"module": "preserve"',
      3,
      (expected: number) => ({
        "tsconfig.json": '{ "compilerOptions": { "module": "preserve" } }\n',
        "lib/index.ts": "export const three: number = 3;\n",
        "main.ts": `import { three } from "./lib";\nif (three !== ${expected}) throw new RangeError("three " + three);\n`,
      }),
    ],
    [
      "an import of an alias of tsconfig.json's paths without an extension",
      '"paths"',
      4,
      (expected: number) => ({
        "tsconfig.json": '{ "compilerOptions": { "paths": { "@lib/*": ["./lib/*"] } } }\n',
        "lib/math.ts": 'export { double } from "./double";\n',
        "lib/double.ts": "export const double = (value: number) => value * 2;\n",
        "main.ts": `import { double } from "@lib/math";\nif (double(2) !== ${expected}) throw new Error("double " + double(2));\n`,
      }),
    ],
    [
      "an import of a package of CommonJS in a project that emits CommonJS",
      '"module": "commonjs"',
      5,
      (expected: number) => ({
        "package.json": '{ "type": "commonjs" }\n',
        "tsconfig.json": '{ "compilerOptions": { "module": "commonjs" } }\n',
        "helper.ts": "export const five: number = 5;\n",
        "main.ts": `import { five } from "./helper";\nif (five !== ${expected}) throw new RangeError("five " + five);\n`,
      }),
    ],
  ])("runs %s as tsx does", (_value, setting, expected, getFiles) => {
    it("agrees with tsx", () => {
      const directory = writeProject(getFiles(expected));
      expect(runNode(directory, "main.ts").status).toBe(1);
      expect(runTsx(directory, "main.ts").status).toBe(0);
      const result = runCli(directory, ["main.ts"]);
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain(
        `tla-ts runs main.ts as tsx runs it, as Node can't load it as written and ${join(directory, "tsconfig.json")} sets ${setting}, which Node doesn't follow`,
      );
    });

    it("rejects another result", () => {
      const directory = writeProject(getFiles(expected + 1));
      const result = runCli(directory, ["main.ts"]);
      expect(getExit(result)).toEqual(getExit(runTsx(directory, "main.ts")));
      expect(result.status).toBe(1);
    });
  });

  it("fails as Node does in a project of nodenext", () => {
    const directory = writeProject({
      "tsconfig.json": '{ "compilerOptions": { "module": "nodenext" } }\n',
      "helper.ts": "export const two: number = 2;\n",
      "main.ts": 'import { two } from "./helper";\nconsole.log(two);\n',
    });
    const result = runCli(directory, ["main.ts"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "main.ts")));
    expect(result.status).toBe(1);
    expect(result.stdout).not.toContain("as tsx runs it");
  });

  it("fails as Node does in a bundler project with no tsx of its own", () => {
    const directory = realpathSync(copyFixtures("passing"));
    writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
    writeFileSync(join(directory, "tsconfig.json"), BUNDLER);
    writeFileSync(join(directory, "helper.ts"), "export const two: number = 2;\n");
    writeFileSync(
      join(directory, "main.ts"),
      'import { two } from "./helper";\nconsole.log(two);\n',
    );
    const result = runCli(directory, ["main.ts"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "main.ts")));
    expect(result.status).toBe(1);
    expect(result.stdout).not.toContain("as tsx runs it");
  });

  it("stops at an enum as Node does in a project that allows only erasable syntax", () => {
    const directory = writeProject({
      "tsconfig.json":
        '{ "compilerOptions": { "module": "esnext", "moduleResolution": "bundler", "erasableSyntaxOnly": true } }\n',
      "main.ts": "enum Color { Red, Green }\nconsole.log(Color.Green);\n",
    });
    const node = runNode(directory, "main.ts");
    expect(node.stderr).toContain("TypeScript enum is not supported in strip-only mode");
    const result = runCli(directory, ["main.ts"]);
    expect(result.stderr).toContain("TypeScript enum is not supported in strip-only mode");
    expect(result.status).toBe(node.status);
    expect(result.stdout).not.toContain("as tsx runs it");
  });

  it("stops at a workspace package that isn't built, which tsx can't load", () => {
    const directory = writeProject({
      "tsconfig.json": BUNDLER,
      "packages/core/package.json":
        '{ "name": "@repo/core", "type": "module", "exports": "./dist/index.js" }\n',
      "packages/core/src/index.ts": "export const six: number = 6;\n",
      "main.ts": 'import { six } from "@repo/core";\nconsole.log(six);\n',
    });
    mkdirSync(join(directory, "node_modules/@repo"));
    symlinkSync(join(directory, "packages/core"), join(directory, "node_modules/@repo/core"));
    expect(runTsx(directory, "main.ts").status).toBe(1);
    const result = runCli(directory, ["main.ts"]);
    expect(`${result.stdout}${result.stderr}`).toContain(
      `tla-ts can't load @repo/core, as tsx loads the files that ${join(directory, "packages/core")}/package.json names, which aren't built, where a bundler may read the package's sources`,
    );
    expect(result.status).not.toBe(0);
  });
});
