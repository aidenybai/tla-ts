import ts from "@typescript/typescript6";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative } from "node:path";
import { build } from "vite-plus";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import {
  copyFixtures,
  FIXTURES,
  getExit,
  getFrame,
  isViolatedInNode,
  runCli,
  runNode,
  runNodeOnJsx,
} from "./typescript-cli-harness";

const getWarnedExit = (result: ReturnType<typeof runNode>) =>
  getExit(result).map((part) =>
    typeof part === "string" ? part.replace(/^\(node:\d+\) /gm, "(node) ") : part,
  );

const runNodeWith = (directory: string, args: string[], environment: Record<string, string> = {}) =>
  spawnSync(process.execPath, args, {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, ...environment },
  });

const runViteBuild = async (directory: string) => {
  await build({
    root: directory,
    logLevel: "silent",
    configFile: false,
    resolve: { tsconfigPaths: true },
    build: { ssr: "main.ts", outDir: "out" },
  });
  return runNode(directory, "out/main.js");
};

const writeBundlerProject = (files: Record<string, string>) => {
  const directory = join(copyFixtures("passing"), "app");
  const project = {
    "package.json": '{ "type": "module" }\n',
    "tsconfig.json":
      '{ "compilerOptions": { "module": "esnext", "moduleResolution": "bundler", "strict": true, "allowJs": true } }\n',
    ...files,
  };
  for (const entry of Object.entries(project)) {
    mkdirSync(dirname(join(directory, entry[0])), { recursive: true });
    writeFileSync(join(directory, entry[0]), entry[1]);
  }
  return directory;
};

const getServerProject = (directory: string) => {
  const file = join(directory, "main.ts");
  const typescript = createRequire(import.meta.url).resolve("@typescript/typescript6");
  const server = spawnSync(
    process.execPath,
    [
      createRequire(typescript).resolve("@typescript/old/lib/tsserver.js"),
      "--disableAutomaticTypingAcquisition",
    ],
    {
      encoding: "utf8",
      input: [
        { seq: 1, type: "request", command: "open", arguments: { file } },
        {
          seq: 2,
          type: "request",
          command: "projectInfo",
          arguments: { file, needFileNameList: false },
        },
      ]
        .map((request) => `${JSON.stringify(request)}\n`)
        .join(""),
    },
  );
  const response = server.stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .find((message) => message.command === "projectInfo");
  return basename(response.body.configFileName);
};

const writeMappedPackage = (options: {
  main: string;
  from: string;
  isLinked: boolean;
  mapped?: string;
}) => {
  const installed = options.isLinked ? "packages/shared" : "node_modules/@app/shared";
  const directory = writeBundlerProject({
    "tsconfig.json": `{ "compilerOptions": { "module": "esnext", "moduleResolution": "bundler", "strict": true, "allowJs": true, "outDir": "out", "paths": { "@app/*": ["${options.mapped ?? "./packages/*/src"}"] } }, "include": ["*.ts", "*.js", "packages/*/src"] }\n`,
    "packages/shared/src/index.ts": 'export const from: string = "source";\n',
    "types/shared.d.ts": "export declare const from: string;\n",
    [`${installed}/package.json`]:
      '{ "name": "@app/shared", "type": "module", "exports": "./dist/index.js" }\n',
    [`${installed}/dist/index.js`]: 'export const from = "package";\n',
    [options.main]: `import { from } from "@app/shared";\nif (from !== "${options.from}") {\n    throw new Error(from);\n}\n`,
  });
  if (options.isLinked) {
    mkdirSync(join(directory, "node_modules/@app"), { recursive: true });
    symlinkSync(join(directory, "packages/shared"), join(directory, "node_modules/@app/shared"));
  }
  return directory;
};

// Node's exit running tsc's output of a project's main.ts, and the CLI's checking main.ts.
const runTscOutput = (directory: string) => {
  const project = ts.getParsedCommandLineOfConfigFile(
    join(directory, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (project === undefined) throw new Error("no project");
  expect(ts.createProgram(project.fileNames, project.options).emit().emitSkipped).toBe(false);
  const shown = getWarnedExit(runNode(directory, "out/main.js")).map((part) =>
    typeof part === "string" ? part.replaceAll("/out/main.js", "/main.ts") : part,
  );
  return [shown, getWarnedExit(runCli(directory, ["main.ts"]))];
};

describe("the CLI with TypeScript files", () => {
  it.each([1, 2])(
    "checks a literal route filename containing brackets with expected value %s",
    (expected) => {
      const directory = copyFixtures("passing");
      const file = "routes/[slug]/page.ts";
      mkdirSync(dirname(join(directory, file)), { recursive: true });
      writeFileSync(
        join(directory, file),
        `const value = 1;\nif (value !== ${expected}) throw new Error("value " + value);\n`,
      );
      const node = runNode(directory, file);
      const result = runCli(directory, [file]);
      expect(getExit(result)).toEqual(getExit(node));
      expect(result.status).toBe(expected === 1 ? 0 : 1);
    },
  );

  describe("loads the file that Node resolves a specifier to", () => {
    const PACKAGES = {
      "node_modules/conditions/package.json":
        '{ "name": "conditions", "exports": { "node": { "import": "./node-import.mjs", "require": "./node-require.cjs" }, "default": "./default.js" } }\n',
      "node_modules/conditions/node-import.mjs": 'export const where = "node-import";\n',
      "node_modules/conditions/node-require.cjs": 'exports.where = "node-require";\n',
      "node_modules/conditions/default.js": 'export const where = "default";\n',
      "node_modules/sync/package.json":
        '{ "name": "sync", "exports": { "module-sync": "./sync.js", "node": { "import": "./node-import.mjs" }, "default": "./default.js" } }\n',
      "node_modules/sync/sync.js": 'export const where = "sync";\n',
      "node_modules/sync/node-import.mjs": 'export const where = "node-import";\n',
      "node_modules/sync/default.js": 'export const where = "default";\n',
      "node_modules/outer/package.json":
        '{ "name": "outer", "type": "module", "exports": { "types": "./index.d.ts", "default": "./index.js" } }\n',
      "node_modules/outer/index.d.ts": "export declare const where: string;\n",
      "node_modules/outer/index.js": 'export { where } from "inner";\n',
      "node_modules/outer/node_modules/inner/package.json":
        '{ "name": "inner", "type": "module", "exports": "./index.js" }\n',
      "node_modules/outer/node_modules/inner/index.js": 'export const where = "nested";\n',
      "node_modules/inner/package.json":
        '{ "name": "inner", "type": "module", "exports": "./index.js" }\n',
      "node_modules/inner/index.js": 'export const where = "top";\n',
      "dep.ts": "module.exports = 2;\n",
      "two.ts": "export const two = 2;\n",
      "other.js": "export const two = 2;\n",
      "dir/index.js": "export const two = 2;\n",
      "bundler/tsconfig.json":
        '{ "compilerOptions": { "module": "preserve", "moduleResolution": "bundler", "allowImportingTsExtensions": true, "noEmit": true } }\n',
      "bundler/other.js": "export const two = 2;\n",
      "bundler/dir/index.js": "export const two = 2;\n",
      "inferred/tsconfig.json": '{ "compilerOptions": { "module": "esnext" } }\n',
      "inferred/other.ts": "export const two = 2;\n",
      "flow.mjs": 'import typeof * as API from "./other.js";\n',
      "bad.mjs": "export const three = 1 +* 2;\n",
    };
    const write = (file: string, source: string) => {
      const directory = copyFixtures("passing");
      for (const entry of Object.entries({ ...PACKAGES, [file]: source })) {
        mkdirSync(dirname(join(directory, entry[0])), { recursive: true });
        writeFileSync(join(directory, entry[0]), entry[1]);
      }
      return dirname(join(directory, file));
    };

    describe.each([
      [
        "a package's exports by the node and import conditions",
        "main.mjs",
        (where: string) =>
          `import { where } from "conditions";\nif (where !== "${where}") throw new Error(where);\n`,
        "node-import",
      ],
      [
        "a package's exports by the node and require conditions",
        "main.cjs",
        (where: string) =>
          `const { where } = require("conditions");\nif (where !== "${where}") throw new Error(where);\n`,
        "node-require",
      ],
      [
        "a package's exports by a condition that TypeScript doesn't take",
        "main.mjs",
        (where: string) =>
          `import { where } from "sync";\nif (where !== "${where}") throw new Error(where);\n`,
        "sync",
      ],
      [
        "a package's dependency from its own node_modules, after the entry imports another copy",
        "main.mts",
        (where: string) =>
          `import { where as top } from "inner";\nimport { where } from "outer";\nif (top !== "top" || where !== "${where}") throw new Error(where);\n`,
        "nested",
      ],
      [
        "a require of a TypeScript file by its name",
        "main.cjs",
        (two: string) =>
          `const two = require("./dep.ts");\nif (two !== ${two}) throw new Error("two");\n`,
        "2",
      ],
      [
        "an import of a directory's index by its name",
        "main.mjs",
        (two: string) =>
          `import { two } from "./dir/index.js";\nif (two !== ${two}) throw new Error("two");\n`,
        "2",
      ],
    ])("loads %s", (_value, file, getScript, expected) => {
      it("agrees with Node", () => {
        const directory = write(file, getScript(expected));
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = write(file, getScript("3"));
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it.each([
      [
        "a require of a TypeScript file without its extension",
        'const two = require("./dep");\nif (two !== 2) throw new Error("two");\n',
      ],
      ["a require of a file that isn't there", 'const missing = require("./missing.cjs");\n'],
      [
        "a rethrow of a missing module error",
        'try { require("./missing.cjs"); } catch (error) { throw error; }\n',
      ],
    ])("prints Node's error for %s", (_value, source) => {
      const directory = write("main.cjs", source);
      const node = runNode(directory, "main.cjs");
      const result = runCli(directory, ["main.cjs"]);
      expect(node.status).toBe(1);
      expect(result.status).toBe(node.status);
      expect(result.stderr).toBe(node.stderr);
    });

    it.each([
      ["a package's own name whose target isn't there", "main.mjs", "own/lost"],
      ["a private import whose target isn't there", "main.mjs", "#lost"],
      ["a scope without a name", "main.mjs", "@/.source"],
      ["an address that isn't a URL", "main.mjs", "https://{{a b}}:80/lib.js?c={{d}}"],
      ["a scheme alone", "main.mjs", "http:"],
      ["a package with a colon", "main.mjs", "@own/a:b/c"],
      ["a directory", "main.mjs", "./dir"],
      ["a file without its extension", "main.mjs", "./other"],
      ["a file without its extension, from another directory", "bundler/main.mjs", "../other"],
      ["a file of the working directory without its extension", "inferred/main.mjs", "./other"],
    ])("prints Node's error for an import of %s", (_value, file, specifier) => {
      const directory = write(file, `import ${JSON.stringify(specifier)};\n`);
      const root = file.includes("/") ? dirname(directory) : directory;
      writeFileSync(
        join(root, "package.json"),
        '{ "name": "own", "exports": { "./lost": "./lost.js" }, "imports": { "#lost": "./lost.js" } }\n',
      );
      const node = runNode(root, file);
      const result = runCli(root, [file]);
      expect(node.status).toBe(1);
      expect(getExit(result)).toEqual(getExit(node));
    });

    it("prints Node's error for an import in a package of CommonJS modules", () => {
      const directory = write("main.js", 'import { two } from "./other.js";\nconsole.log(two);\n');
      writeFileSync(join(directory, "package.json"), '{ "type": "commonjs" }\n');
      const node = runNode(directory, "main.js");
      const result = runCli(directory, ["main.js"]);
      expect(node.status).toBe(1);
      expect(getWarnedExit(result)).toEqual(getWarnedExit(node));
    });

    it("prints the nested require stack for the request that actually fails", () => {
      const directory = write("main.cjs", 'require("./child.cjs");\n');
      for (const request of ["./missing.cjs", "./another.cjs"]) {
        writeFileSync(join(directory, "child.cjs"), `require(${JSON.stringify(request)});\n`);
        const node = runNode(directory, "main.cjs");
        const result = runCli(directory, ["main.cjs"]);
        expect(node.status).toBe(1);
        expect(result.status).toBe(node.status);
        expect(result.stderr).toBe(node.stderr);
        expect(result.stderr).toContain(`Cannot find module '${request}'`);
      }
    });

    it("does not print the original module error after its code changes", () => {
      const directory = write(
        "main.cjs",
        'try { require("./missing.cjs"); } catch (error) { error.code = "changed"; throw error; }\n',
      );
      const node = runNode(directory, "main.cjs");
      const result = runCli(directory, ["main.cjs"]);
      expect(node.status).toBe(1);
      expect(node.stderr).toContain("code: 'changed'");
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't print what Node prints for this uncaught exception",
      );
    });

    it.each([
      [
        "a function's require of a file that isn't there, which it runs",
        "main.cjs",
        'const load = () => require("./missing.cjs");\nload();\n',
        1,
        "tla-ts can't print what Node prints for this uncaught exception",
      ],
      [
        "a require of a file whose name's case differs from the file's",
        "main.cjs",
        'const two = require("./Dep");\nif (two !== 2) throw new Error("two");\n',
        1,
        "main.cjs:1:21 tla-ts can't load the module ./Dep",
      ],
      [
        "an import of a file that isn't there, after one of a built-in module that Node lacks",
        "main.mjs",
        'import "node:missing";\nimport "./missing.mjs";\n',
        1,
        "tla-ts can't load the module node:missing",
      ],
      [
        "an import of a file that isn't there, from a TypeScript file in node_modules",
        "node_modules/local/main.ts",
        'import "./missing.mjs";\nexport const one: number = 1;\n',
        1,
        "tla-ts can't load the module ./missing.mjs",
      ],
    ])("stops at %s", (_value, file, source, nodeStatus, stop) => {
      const directory = write(file, source);
      const name = basename(file);
      expect(runNode(directory, name).status).toBe(nodeStatus);
      const result = runCli(directory, [name]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(stop);
    });

    it("loads an import whose name's case differs from the file's only where the file system finds it", () => {
      const directory = write(
        "main.mjs",
        'import { two } from "./Other.js";\nif (two !== 2) throw new Error("two");\n',
      );
      const isFound = existsSync(join(directory, "Other.js"));
      const result = runCli(directory, ["main.mjs"]);
      expect([
        runNode(directory, "main.mjs").status,
        result.status,
        (result.stdout + result.stderr).includes("tla-ts can't load the module ./Other.js"),
      ]).toEqual(isFound ? [0, 0, false] : [1, 255, true]);
    });

    describe.each([
      [
        "a file that isn't there",
        "main.mjs",
        'import "./missing.mjs";\n',
        'import "./absent.mjs";\n',
      ],
      [
        "an extensionless name, where Node hints at the file",
        "main.mjs",
        'import { two } from "./other";\nconsole.log(two);\n',
        'import { two } from "./dir/index";\nconsole.log(two);\n',
      ],
      [
        "an extensionless name of no file under a bundler tsconfig",
        "bundler/main.ts",
        'import { two } from "./absent";\nconsole.log(two);\n',
        'import { two } from "./another";\nconsole.log(two);\n',
      ],
      [
        "an extensionless name under a tsconfig whose bundler resolution TypeScript only infers",
        "inferred/main.ts",
        'import { two } from "./other";\nconsole.log(two);\n',
        'import { two } from "./another";\nconsole.log(two);\n',
      ],
      [
        "a .js name of a file that only its TypeScript has",
        "main.mjs",
        'import { two } from "./two.js";\nconsole.log(two);\n',
        'import { two } from "./three.js";\nconsole.log(two);\n',
      ],
      [
        "a .js name that no TypeScript source compiles to, from a TypeScript file",
        "main.ts",
        'import { two } from "./three.js";\nconsole.log(two);\n',
        'import { two } from "./four.js";\nconsole.log(two);\n',
      ],
      [
        "a directory",
        "main.mjs",
        'import { two } from "./dir";\nconsole.log(two);\n',
        'import { two } from "./bundler/dir";\nconsole.log(two);\n',
      ],
      [
        "a module whose syntax TypeScript and Node reject",
        "main.mjs",
        'import "./flow.mjs";\nimport "./missing.mjs";\n',
        'import "./bad.mjs";\nimport "./missing.mjs";\n',
      ],
      [
        "a file that isn't there, before a module whose syntax TypeScript and Node reject",
        "main.mjs",
        'import "./missing.mjs";\nimport "./flow.mjs";\n',
        'import "./absent.mjs";\nimport "./flow.mjs";\n',
      ],
      [
        "a package's subpath that its exports don't name",
        "main.mjs",
        'import "conditions/missing";\n',
        'import "sync/missing";\n',
      ],
      [
        "a package's name that isn't valid",
        "main.mjs",
        'import "@conditions";\n',
        'import "@sync";\n',
      ],
      [
        "a file that a module the entry imports first imports",
        "main.mjs",
        'import "./first.mjs";\nimport "./missing.mjs";\nconsole.log("main");\n',
        'import "./missing.mjs";\nimport "./first.mjs";\nconsole.log("main");\n',
      ],
    ])("fails as Node does at an import of %s", (_value, file, source, other) => {
      const getRun = (text: string) => {
        const directory = write(file, text);
        writeFileSync(
          join(directory, "first.mjs"),
          'console.log("first");\nimport "./gone.mjs";\n',
        );
        const name = basename(file);
        return [runNode(directory, name), runCli(directory, [name])];
      };

      it("agrees with Node", () => {
        const [node, cli] = getRun(source);
        expect([node.status, node.stdout]).toEqual([1, ""]);
        expect(getExit(cli)).toEqual(getExit(node));
      });

      it("rejects another result", () => {
        const [node, cli] = getRun(other);
        expect(getExit(cli)).toEqual(getExit(node));
        expect(getExit(cli)).not.toEqual(getExit(getRun(source)[1]));
      });
    });

    describe.each([
      ["a file that isn't there", "main.mjs", "./missing.mjs", "./absent"],
      ["a directory", "main.mjs", "./dir", "./dir/"],
      ["a package's name that isn't valid", "main.mjs", "@conditions", "conditions/missing"],
      ["a file that isn't there, from a CommonJS module", "main.cjs", "./missing.mjs", "./dir"],
    ])("rejects an import() of %s with Node's error", (_value, file, specifier, other) => {
      const getRun = (imported: string) => {
        const directory = write(
          file,
          `import(${JSON.stringify(imported)}).catch((error) => {\n  throw new Error([error instanceof Error, error instanceof TypeError, error.constructor === Error, String(error), error.code, error.url, Object.keys(error), Object.getOwnPropertyNames(error)].join("|"));\n});\n`,
        );
        return [runNode(directory, file), runCli(directory, [file])];
      };

      it("agrees with Node", () => {
        const [node, cli] = getRun(specifier);
        expect(node.status).toBe(1);
        expect(getExit(cli)).toEqual(getExit(node));
      });

      it("rejects another result", () => {
        const [node, cli] = getRun(other);
        expect(getExit(cli)).toEqual(getExit(node));
        expect(getExit(cli)).not.toEqual(getExit(getRun(specifier)[1]));
      });
    });

    describe.each([
      ["the entry", "main.cjs", "", "./missing.cjs", "./absent"],
      [
        "a module that the entry requires",
        "main.cjs",
        'require("./lib.cjs");\n',
        "./missing.cjs",
        "./sub/missing.cjs",
      ],
      [
        "a module that an ES module imports",
        "main.mjs",
        'import "./lib.cjs";\n',
        "./missing.cjs",
        "/missing.cjs",
      ],
      ["the entry, by a package's name,", "main.cjs", "", "absent", "absent/lib"],
      [
        "a module that the entry requires, by a package's name,",
        "main.cjs",
        'require("./lib.cjs");\n',
        "absent",
        "@scope/absent",
      ],
    ])(
      "throws Node's error where %s requires a file that isn't there",
      (_value, file, main, specifier, other) => {
        const getRun = (required: string) => {
          const caught = `globalThis.ran = (globalThis.ran ?? "") + "${main === "" ? "main" : "lib"}";\ntry {\n  require(${JSON.stringify(required)});\n} catch (error) {\n  throw new Error([globalThis.ran, error instanceof Error, error.constructor === Error, error.code, error.message, error.requireStack, Object.keys(error), Object.getOwnPropertyNames(error)].join("|"));\n}\n`;
          const directory = write(file, main === "" ? caught : `globalThis.ran = "main";\n${main}`);
          writeFileSync(join(directory, "lib.cjs"), caught);
          return [runNode(directory, file), runCli(directory, [file])];
        };

        it("agrees with Node", () => {
          const [node, cli] = getRun(specifier);
          expect(node.status).toBe(1);
          expect(getExit(cli)).toEqual(getExit(node));
        });

        it("rejects another result", () => {
          const [node, cli] = getRun(other);
          expect(getExit(cli)).toEqual(getExit(node));
          expect(getExit(cli)).not.toEqual(getExit(getRun(specifier)[1]));
        });
      },
    );

    // A require runs only where its function or its branch does, as Node loads nothing for it before.
    it.each([
      ["a function, which never runs,", 'const load = () => require("./missing.cjs");\n'],
      [
        "a branch, which it doesn't take,",
        'const mode = typeof window === "object" ? require("./missing.cjs") : "node";\n',
      ],
      [
        "a try, which catches nothing,",
        'try {\n  if (typeof window === "object") require("./missing.cjs");\n} catch {}\n',
      ],
    ])("runs a module where %s requires a file that isn't there", (_value, source) => {
      const directory = write("main.cjs", source);
      expect(runNode(directory, "main.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["main.cjs"]))).toEqual([0, ""]);
    });
  });

  it("stops when Node redirects a .ts import away from the file TypeScript checks", () => {
    const directory = writeBundlerProject({
      "tsconfig.json":
        '{ "compilerOptions": { "module": "nodenext", "allowImportingTsExtensions": true, "noEmit": true } }\n',
      "main.ts":
        'import { read } from "./use.ts";\nexport const check = () => read() === "node";\nif (!check()) throw new Error();\n',
      "use.ts": 'import { value } from "./value.ts";\nexport const read = () => value;\n',
      "value.ts": 'export const value: string = "checker";\n',
      "node.ts": 'export const value: string = "node";\n',
      "loader.mjs": `import { registerHooks } from "node:module";
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier === "./value.ts" ? "./node.ts" : specifier, context),
});
`,
    });
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ["--import", "./loader.mjs", ...args], {
        cwd: directory,
        encoding: "utf8",
      });
    expect(getExit(run("main.ts"))).toEqual([0, ""]);
    expect(getExit(run(DIST_CLI, "main.ts"))).toEqual([
      255,
      `TlaTypeScriptError: ${join(realpathSync(directory), "use.ts")}:1:23 tla-ts can't read the types of a module that Node loads from another file than TypeScript reads\n`,
    ]);
  });

  describe("loads a specifier that a bundler project's tsconfig paths map, as Vite's build with those paths runs it", () => {
    const getRun = (two: string) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(join(directory, "src/lib"), { recursive: true });
      const files = {
        "package.json": '{ "type": "module" }\n',
        "tsconfig.json":
          '{ "compilerOptions": { "module": "esnext", "moduleResolution": "bundler", "strict": true, "paths": { "@/*": ["./src/*"] } } }\n',
        "src/lib/two.ts": "export const two: number = 2;\n",
        "main.ts": `import { two } from "@/lib/two";\nif (two !== ${two}) {\n    throw new Error("two");\n}\n`,
      };
      for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
      return directory;
    };

    it("agrees with Node", async () => {
      const directory = getRun("2");
      expect(getExit(await runViteBuild(directory))).toEqual([0, ""]);
      expect(getExit(runCli(directory, ["main.ts"]))).toEqual([0, ""]);
    });

    it("rejects another result", async () => {
      const directory = getRun("3");
      const node = await runViteBuild(directory);
      const cli = runCli(directory, ["main.ts"]);
      expect(node.status).toBe(1);
      expect(node.stderr).toContain("Error: two");
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain("Error: two");
    });
  });

  describe("loads the source that a bundler project's tsconfig paths map a linked workspace package to, as Vite's build with those paths runs it", () => {
    it("agrees with Node", async () => {
      const directory = writeMappedPackage({ main: "main.ts", from: "source", isLinked: true });
      expect(getExit(await runViteBuild(directory))).toEqual([0, ""]);
      expect(getExit(runCli(directory, ["main.ts"]))).toEqual([0, ""]);
    });

    it("rejects another result", async () => {
      const directory = writeMappedPackage({ main: "main.ts", from: "package", isLinked: true });
      const node = await runViteBuild(directory);
      const cli = runCli(directory, ["main.ts"]);
      expect(node.status).toBe(1);
      expect(node.stderr).toContain("Error: source");
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain("Error: source");
    });
  });

  it("stops where tsconfig paths map an installed copy of a package to source, as Vite's build and Node load different files", async () => {
    const directory = writeMappedPackage({ main: "main.ts", from: "source", isLinked: false });
    expect(getExit(await runViteBuild(directory))).toEqual([0, ""]);
    expect(runNode(directory, "main.ts").stderr).toContain("Error: package");
    const cli = runCli(directory, ["main.ts"]);
    expect(cli.status).toBe(255);
    expect(cli.stderr).toContain(
      "tla-ts can't read the types of a module that Node loads from another file than TypeScript reads",
    );
  });

  describe.each([
    [
      "a TypeScript file imports and tsconfig paths map to a declaration file",
      "main.ts",
      "./types/*.d.ts",
    ],
    ["a JavaScript file imports and tsconfig paths map to source", "main.js", "./packages/*/src"],
  ])("loads the linked workspace package that %s, as Node runs it", (_name, main, mapped) => {
    it("agrees with Node", () => {
      const directory = writeMappedPackage({ main, from: "package", isLinked: true, mapped });
      expect(getExit(runNode(directory, main))).toEqual([0, ""]);
      expect(getExit(runCli(directory, [main]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeMappedPackage({ main, from: "source", isLinked: true, mapped });
      const node = runNode(directory, main);
      const cli = runCli(directory, [main]);
      expect(node.status).toBe(1);
      expect(node.stderr).toContain("Error: package");
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain("Error: package");
    });
  });

  describe.each([
    ["a file", "./two", "two.ts"],
    ["a directory's index", "./lib", "lib/index.ts"],
    ["its own directory's index", ".", "index.ts"],
  ])(
    "loads a relative specifier without an extension that names %s in a bundler project, as Vite's build runs it",
    (_title, specifier, file) => {
      const getRun = (two: string) =>
        writeBundlerProject({
          [file]: "export const two: number = 2;\n",
          "main.ts": `import { two } from "${specifier}";\nif (two !== ${two}) {\n    throw new Error("two");\n}\n`,
        });

      it("agrees with Node", async () => {
        const directory = getRun("2");
        expect(getExit(await runViteBuild(directory))).toEqual([0, ""]);
        expect(getExit(runCli(directory, ["main.ts"]))).toEqual([0, ""]);
      });

      it("rejects another result", async () => {
        const directory = getRun("3");
        const node = await runViteBuild(directory);
        const cli = runCli(directory, ["main.ts"]);
        expect(node.status).toBe(1);
        expect(node.stderr).toContain("Error: two");
        expect(cli.status).toBe(1);
        expect(cli.stderr).toContain("Error: two");
      });
    },
  );

  describe("loads a relative specifier without an extension from a bundler project that the entry imports, as Vite's build runs it", () => {
    const getRun = (two: string) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(join(directory, "lib"), { recursive: true });
      const files = {
        "package.json": '{ "type": "module" }\n',
        "lib/tsconfig.json":
          '{ "compilerOptions": { "module": "esnext", "moduleResolution": "bundler", "strict": true, "allowImportingTsExtensions": true, "noEmit": true } }\n',
        "lib/one.ts": "export const one = (): number => 1;\n",
        "lib/two.ts": 'import { one } from "./one";\nexport const two = (): number => one() + 1;\n',
        "main.ts": `import { two } from "./lib/two.ts";\nif (two() !== ${two}) {\n    throw new Error("two");\n}\n`,
      };
      for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
      return directory;
    };

    it("agrees with Node", async () => {
      const directory = getRun("2");
      expect(getExit(await runViteBuild(directory))).toEqual([0, ""]);
      expect(getExit(runCli(directory, ["main.ts"]))).toEqual([0, ""]);
    });

    it("rejects another result", async () => {
      const directory = getRun("3");
      const node = await runViteBuild(directory);
      const cli = runCli(directory, ["main.ts"]);
      expect(node.status).toBe(1);
      expect(node.stderr).toContain("Error: two");
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain("Error: two");
    });
  });

  describe.each([
    ["a file", "./two", "two.ts"],
    ["a directory's index", "./lib", "lib/index.ts"],
  ])(
    "loads a relative specifier without an extension that names %s in a project of Node10 resolution, as Node runs tsc's output",
    (_title, specifier, file) => {
      const getRun = (two: string) =>
        runTscOutput(
          writeBundlerProject({
            "package.json": "{}\n",
            "tsconfig.json":
              '{ "compilerOptions": { "module": "commonjs", "moduleResolution": "node", "strict": true, "outDir": "out" } }\n',
            [file]: "export const two: number = 2;\n",
            "main.ts": `import { two } from "${specifier}";\nif (two !== ${two}) {\n    throw new Error("two");\n}\n`,
          }),
        );

      it("agrees with Node", () => {
        const [node, cli] = getRun("2");
        expect(node).toEqual([0, ""]);
        expect(cli[0]).toBe(0);
      });

      it("rejects another result", () => {
        const [node, cli] = getRun("3");
        expect(node[0]).toBe(1);
        expect(node[1]).toContain("Error: two");
        expect(cli[0]).toBe(1);
        expect(cli[1]).toContain("Error: two");
      });
    },
  );

  describe.each<[string, Record<string, string>]>([
    [
      "references",
      {
        "tsconfig.json":
          '{ "files": [], "references": [{ "path": "./absent" }, { "path": "./lib" }, { "path": "./tsconfig.build.json" }] }\n',
        "lib/tsconfig.json": '{ "compilerOptions": { "composite": true } }\n',
        "lib/one.ts": "export const one: number = 1;\n",
      },
    ],
    [
      "references through a project that references it back",
      {
        "tsconfig.json": '{ "files": [], "references": [{ "path": "./lib" }] }\n',
        "lib/tsconfig.json":
          '{ "files": [], "references": [{ "path": ".." }, { "path": "../tsconfig.build.json" }] }\n',
      },
    ],
  ])(
    "loads a relative specifier without an extension from a bundler project that the nearest tsconfig %s, as Vite's build runs it",
    (_title, configs) => {
      const getRun = (two: string, include: string) =>
        writeBundlerProject({
          ...configs,
          "tsconfig.build.json": `{ "compilerOptions": { "composite": true, "module": "esnext", "moduleResolution": "bundler", "strict": true }, "include": ["${include}"] }\n`,
          "two.ts": "export const two: number = 2;\n",
          "main.ts": `import { two } from "./two";\nif (two !== ${two}) {\n    throw new Error("two");\n}\n`,
        });

      it("agrees with Node", async () => {
        const directory = getRun("2", "*.ts");
        expect(getExit(await runViteBuild(directory))).toEqual([0, ""]);
        expect(getExit(runCli(directory, ["main.ts"]))).toEqual([0, ""]);
      });

      it("rejects another result", async () => {
        const directory = getRun("3", "*.ts");
        const node = await runViteBuild(directory);
        const cli = runCli(directory, ["main.ts"]);
        expect(node.status).toBe(1);
        expect(node.stderr).toContain("Error: two");
        expect(cli.status).toBe(1);
        expect(cli.stderr).toContain("Error: two");
      });

      it("fails as Node does where that project leaves the file out", () => {
        const directory = getRun("2", "two.ts");
        const node = runNode(directory, "main.ts");
        expect(node.status).toBe(1);
        expect(node.stderr).toContain("ERR_MODULE_NOT_FOUND");
        expect(getExit(runCli(directory, ["main.ts"]))).toEqual(getExit(node));
      });
    },
  );

  describe.each<[string, Record<string, string[]>, string]>([
    ["the nearest tsconfig references both", { "tsconfig.json": ["first", "second"] }, "first"],
    [
      "the nearest tsconfig references the second and a project that references the first",
      { "tsconfig.json": ["outer", "second"], "tsconfig.outer.json": ["first"] },
      "second",
    ],
    [
      "the first is a level deeper below an earlier reference than the second is below a later one",
      {
        "tsconfig.json": ["outer", "other"],
        "tsconfig.outer.json": ["inner"],
        "tsconfig.inner.json": ["first"],
        "tsconfig.other.json": ["second"],
      },
      "first",
    ],
  ])(
    "reads a file that two projects include by the one that TypeScript's server picks where %s",
    (_title, references, picked) => {
      it.each(["first", "second"])("and only the %s is a bundler project", (bundler) => {
        const getOptions = (name: string) =>
          name === bundler
            ? '"module": "esnext", "moduleResolution": "bundler"'
            : '"module": "nodenext"';
        const directory = writeBundlerProject({
          ...Object.fromEntries(
            Object.entries(references).map((entry) => [
              entry[0],
              `${JSON.stringify({ files: [], references: entry[1].map((path) => ({ path: `./tsconfig.${path}.json` })) })}\n`,
            ]),
          ),
          ...Object.fromEntries(
            ["first", "second"].map((name) => [
              `tsconfig.${name}.json`,
              `{ "compilerOptions": { "composite": true, ${getOptions(name)}, "strict": true }, "include": ["*.ts"] }\n`,
            ]),
          ),
          "two.ts": "export const two: number = 2;\n",
          "main.ts":
            'import { two } from "./two";\nif (two !== 2) {\n    throw new Error("two");\n}\n',
        });
        const node = runNode(directory, "main.ts");
        expect(node.stderr).toContain("ERR_MODULE_NOT_FOUND");
        expect(getServerProject(directory)).toBe(`tsconfig.${picked}.json`);
        expect(getExit(runCli(directory, ["main.ts"]))).toEqual(
          bundler === picked ? [0, ""] : getExit(node),
        );
      });
    },
  );

  it.each([
    ["./foo", { "foo.ts": "ts", "foo.js": "js" }, "foo.ts, foo.js", "js"],
    ["./foo", { "foo.ts": "ts", "foo.tsx": "tsx" }, "foo.ts, foo.tsx", "ts"],
    ["./lib", { "lib/index.ts": "ts", "lib/index.js": "js" }, "index.ts, index.js", "js"],
  ])(
    "stops at %s in a bundler project where it names %o, which bundlers choose between differently",
    async (specifier, sources, shown, vite) => {
      const directory = writeBundlerProject({
        ...Object.fromEntries(
          Object.entries(sources).map((entry) => [entry[0], `export const v = "${entry[1]}";\n`]),
        ),
        "main.ts": `import { v } from "${specifier}";\nthrow new Error(v);\n`,
      });
      expect((await runViteBuild(directory)).stderr).toContain(`Error: ${vite}`);
      const result = runCli(directory, ["main.ts"]);
      expect(result.status).toBe(255);
      expect(result.stderr).toBe(
        `TlaTypeScriptError: main.ts:1:19 tla-ts can't tell which of ${shown} a bundler loads for ${specifier}, as bundlers pick different ones\n`,
      );
    },
  );

  describe.each([
    ["a .js name to its .ts source", "two.ts", "./two.js"],
    ["a .mjs name to its .mts source", "two.mts", "./two.mjs"],
    ["a .js name to its .tsx source", "two.tsx", "./two.js"],
  ])("loads %s, as Node runs tsc's output", (_value, source, specifier) => {
    const getRun = (two: string) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      const files = {
        "package.json": '{ "type": "module" }\n',
        "tsconfig.json":
          '{ "compilerOptions": { "module": "nodenext", "jsx": "react-jsx", "strict": true, "outDir": "out" } }\n',
        [source]: "export const two: number = 2;\n",
        "main.ts": `import { two } from "${specifier}";\nif (two !== ${two}) {\n    throw new Error("two");\n}\n`,
      };
      for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
      const project = ts.getParsedCommandLineOfConfigFile(
        join(directory, "tsconfig.json"),
        {},
        { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
      );
      if (project === undefined) throw new Error("no project");
      expect(ts.createProgram(project.fileNames, project.options).emit().emitSkipped).toBe(false);
      const node = runNode(directory, "out/main.js");
      const shown = getExit(node).map((part) =>
        typeof part === "string" ? part.replaceAll("/out/main.js", "/main.ts") : part,
      );
      return [shown, getExit(runCli(directory, ["main.ts"]))];
    };

    it("agrees with Node", () => {
      const [node, cli] = getRun("2");
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun("3");
      expect(node[0]).toBe(1);
      expect(node[1]).toContain("Error: two");
      expect(cli).toEqual(node);
    });
  });

  describe("compiles TypeScript that Node can't strip as tsc does, where the project allows it", () => {
    const getSource = (expected: string) =>
      `enum Color {\n    Red,\n    Green = 4,\n    Blue\n}\nnamespace Shapes {\n    export const sides = 3;\n}\nclass Point {\n    constructor(public x: number, private readonly y: number) { }\n    sum() {\n        return this.x + this.y;\n    }\n}\nconst total = Color.Blue + Shapes.sides + new Point(1, 2).sum();\nif (total !== ${expected}) {\n    throw new Error("total " + total);\n}\nexport {};\n`;
    const write = (expected: string, options: string, manifest: string) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      writeFileSync(join(directory, "package.json"), manifest);
      writeFileSync(
        join(directory, "tsconfig.json"),
        `{ "compilerOptions": { "target": "esnext", "strict": true, "outDir": "out", ${options} } }\n`,
      );
      writeFileSync(join(directory, "main.ts"), getSource(expected));
      return directory;
    };
    const getRun = (expected: string) =>
      runTscOutput(write(expected, '"module": "nodenext"', '{ "type": "module" }\n'));
    const getTypelessRun = (expected: string) =>
      runTscOutput(write(expected, '"module": "esnext", "moduleResolution": "bundler"', "{}\n"));

    it("agrees with Node running tsc's output", () => {
      const [node, cli] = getRun("11");
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun("12");
      expect(node[0]).toBe(1);
      expect(node[1]).toContain("Error: total 11");
      expect(cli).toEqual(node);
    });

    it("agrees with Node where package.json names no type", () => {
      const [node, cli] = getTypelessRun("11");
      expect(node[0]).toBe(0);
      expect(node[1]).toMatch(/^\(node\) \[MODULE_TYPELESS_PACKAGE_JSON\] Warning: /);
      expect(cli).toEqual(node);
    });

    it("rejects another result where package.json names no type", () => {
      const [node, cli] = getTypelessRun("12");
      expect(node[0]).toBe(1);
      expect(node[1]).toContain("Error: total 11");
      expect(cli).toEqual(node);
    });

    it("stops as Node does where the project sets erasableSyntaxOnly", () => {
      const directory = write(
        "11",
        '"module": "nodenext", "erasableSyntaxOnly": true',
        '{ "type": "module" }\n',
      );
      expect(runNode(directory, "main.ts").stderr).toContain(
        "TypeScript enum is not supported in strip-only mode",
      );
      const result = runCli(directory, ["main.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("TypeScript enum is not supported in strip-only mode");
    });
  });

  it.each([
    ["a target before ES2022", '"target": "es2020"'],
    ["useDefineForClassFields off", '"target": "esnext", "useDefineForClassFields": false'],
  ])(
    "keeps the method that a field without an initializer redeclares, as tsc does for %s",
    (_name, options) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "tsconfig.json"),
        `{ "compilerOptions": { "module": "nodenext", ${options}, "strict": true, "outDir": "out" } }\n`,
      );
      writeFileSync(
        join(directory, "main.ts"),
        'class Base {\n  read() {\n    return 1;\n  }\n}\nclass Sub extends Base {\n  override read!: () => number;\n}\nif (typeof new Sub().read !== "function") {\n  throw new Error("read");\n}\nexport {};\n',
      );
      const [node, cli] = runTscOutput(directory);
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    },
  );

  it.each([
    ["never", 0],
    ["epoch", 12],
    ["later", 12],
  ])(
    "takes each way that Node takes where another file's switch reads a time (not %s)",
    (kind, status) => {
      const directory = writeBundlerProject({
        "kind.ts":
          'export const getKind = (time: number) => {\n  switch (time) {\n    case 0:\n      return "epoch";\n    default:\n      return "later";\n  }\n};\n',
        "main.ts": `import { getKind } from "./kind.ts";\nlet kind = "none";\nexport const run = () => {\n  kind = getKind(Date.now());\n};\nexport const isRight = () => kind !== "${kind}";\n`,
        "clock.mjs":
          'const main = await import("./main.ts");\nconst times = [0, 1];\nconst rights = times.map((time) => {\n  Date.now = () => time;\n  main.run();\n  return main.isRight();\n});\nprocess.exitCode = rights.includes(false) ? 12 : 0;\n',
      });
      expect(runNode(directory, "clock.mjs").status).toBe(status);
      expect(runCli(directory, ["main.ts"]).status).toBe(status);
    },
  );

  describe("runs a file that tsc compiles as the ES module it writes", () => {
    const write = (options: string, source: string, manifest = "{}\n") => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      writeFileSync(join(directory, "package.json"), manifest);
      writeFileSync(
        join(directory, "tsconfig.json"),
        `{ "compilerOptions": { ${options}, "moduleResolution": "bundler", "strict": true, "outDir": "out" } }\n`,
      );
      writeFileSync(join(directory, "main.ts"), source);
      return directory;
    };
    const getSource = (isExpected: boolean) =>
      `class Box {\n    value?: number;\n}\nconst box: Record<string, unknown> = Object.freeze({ ...new Box() });\nlet isStrict = false;\ntry {\n    box.size = 1;\n}\ncatch {\n    isStrict = true;\n}\nif (isStrict !== ${isExpected}) {\n    throw new Error("strict " + isStrict);\n}\nexport {};\n`;

    describe.each([
      ["module set to esnext", '"module": "esnext", "target": "es2020"'],
      ["module left out", '"target": "es2020"'],
    ])("where package.json names no type, with %s", (_name, options) => {
      it("agrees with Node running tsc's output", () => {
        const [node, cli] = runTscOutput(write(options, getSource(true)));
        expect(node[0]).toBe(0);
        expect(node[1]).toMatch(/^\(node\) \[MODULE_TYPELESS_PACKAGE_JSON\] Warning: /);
        expect(cli).toEqual(node);
      });

      it("rejects another result", () => {
        const [node, cli] = runTscOutput(write(options, getSource(false)));
        expect(node[0]).toBe(1);
        expect(node[1]).toContain("Error: strict true");
        expect(cli).toEqual(node);
      });
    });

    describe.each([
      ["in a CommonJS package", '{ "type": "commonjs" }\n'],
      ["where package.json names no type", "{}\n"],
    ])("keeps an import that calls require %s", (_place, manifest) => {
      it.each([
        ["agrees", "main.ts", 0],
        ["rejects another result", "lib.ts", 1],
      ])("%s", (_name, base, status) => {
        const directory = write(
          '"module": "esnext", "target": "es2020"',
          `import path = require("node:path");\nclass Box {\n    value?: number;\n}\nnew Box();\nif (path.basename("/app/main.ts") !== "${base}") {\n    throw new Error("another base");\n}\n`,
          manifest,
        );
        const run = runCli(directory, ["main.ts"]);
        expect(run.status).toBe(status);
        expect(`${run.stdout}${run.stderr}`.includes("Error: another base")).toBe(status === 1);
      });
    });
  });

  describe("runs a decorated class without fields as tsc compiles it in a project", () => {
    const getRun = (options: string, source: string) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "tsconfig.json"),
        `{ "compilerOptions": { ${options}, "module": "nodenext", "strict": true, "outDir": "out" } }\n`,
      );
      writeFileSync(join(directory, "part.ts"), "export interface Part {\n    size: number;\n}\n");
      writeFileSync(join(directory, "main.ts"), source);
      return runTscOutput(directory);
    };
    const getSource = (count: number) =>
      `const names: string[] = [];\nconst register = (target: { name: string }, _context?: unknown): void => {\n    names.push(target.name);\n};\n@register\nclass Box {\n}\nif (names.length !== ${count} || names[0] !== new Box().constructor.name) {\n    throw new Error("names " + names.join());\n}\nexport {};\n`;

    describe.each([
      ["legacy decorators", '"target": "es2022", "experimentalDecorators": true'],
      ["standard decorators", '"target": "es2022"'],
      ["erasableSyntaxOnly", '"target": "es2022", "erasableSyntaxOnly": true'],
    ])("with %s", (_name, options) => {
      it("agrees with Node running tsc's output", () => {
        const [node, cli] = getRun(options, getSource(1));
        expect(node).toEqual([0, ""]);
        expect(cli).toEqual(node);
      });

      it("rejects another result", () => {
        const [node, cli] = getRun(options, getSource(2));
        expect(node[0]).toBe(1);
        expect(node[1]).toContain("Error: names Box");
        expect(cli).toEqual(node);
      });
    });

    it.each([
      ["behind a comment", "/* note */ @register"],
      ["behind the last line of a comment", "/**\n * @note text\n */ @register"],
      ["between comments with tags", "// @note\n@register // @note"],
      ["on the line of the class", "@register class Other {\n}\n@register"],
    ])("applies a decorator %s", (_name, decorator) => {
      const source = getSource(decorator.includes("Other") ? 2 : 1)
        .replace("@register", decorator)
        .replace("names[0]", "names.at(-1)");
      const [node, cli] = getRun('"target": "es2022"', source);
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    });

    it.each([
      ["agrees", "Part", 0],
      ["rejects another type", "Box", 1],
    ])("loads an imported parameter type where module is commonjs: %s", (_name, type, status) => {
      const directory = writeBundlerProject({
        "package.json": "{}\n",
        "tsconfig.json":
          '{ "compilerOptions": { "module": "commonjs", "moduleResolution": "bundler", "target": "es2022", "strict": true, "outDir": "out", "experimentalDecorators": true, "emitDecoratorMetadata": true } }\n',
        "part.ts": "export class Part {\n}\n",
        "main.ts": `import { Part } from "./part.js";\nconst types: unknown[] = [];\nObject.assign(Reflect, {\n    metadata: (_key: string, value: unknown) => () => {\n        types.push(value);\n    }\n});\nconst register = (_target: object): void => { };\n@register\nclass Box {\n    constructor(part: Part) {\n        void part;\n    }\n}\nconst [parameters] = types as [unknown[]];\nif (parameters[0] !== ${type}) {\n    throw new Error("another type");\n}\n`,
      });
      const runs = runTscOutput(directory);
      expect([runs[0][0], runs[1][0]]).toEqual([status, status]);
      expect(runs.map((run) => `${run[1]}`.includes("Error: another type"))).toEqual([
        status === 1,
        status === 1,
      ]);
    });

    describe.each([
      ["a class", "", "class Part {\n}", "Part"],
      ["a class with isolatedModules", ', "isolatedModules": true', "class Part {\n}", "Part"],
      ["an imported interface", "", 'import { Part } from "./part.js";', "Object"],
    ])("with emitDecoratorMetadata and a parameter of %s", (_name, option, part, written) => {
      it.each([
        ["agrees with Node running tsc's output", written, 0],
        ["rejects another type", "Box", 1],
      ])("%s", (_result, type, status) => {
        const [node, cli] = getRun(
          `"target": "es2022", "experimentalDecorators": true, "emitDecoratorMetadata": true${option}`,
          `${part}\nconst types: unknown[] = [];\nObject.assign(Reflect, {\n    metadata: (_key: string, value: unknown) => () => {\n        types.push(value);\n    }\n});\nconst register = (_target: object): void => { };\n@register\nclass Box {\n    constructor(part: Part) {\n        void part;\n    }\n}\nconst [parameters] = types as [unknown[]];\nif (parameters[0] !== ${type}) {\n    throw new Error("another type");\n}\nexport {};\n`,
        );
        expect(node[0]).toBe(status);
        expect(`${node[1]}`.includes("Error: another type")).toBe(status === 1);
        expect(cli).toEqual(node);
      });
    });
  });

  describe("names a constant that the project only declares", () => {
    const getRuns = (declaration: string, source: string, files: Record<string, string> = {}) => {
      const directory = writeBundlerProject({
        "src/env.d.ts": declaration,
        "main.ts": source,
        ...files,
      });
      return { node: runNode(directory, "main.ts"), cli: runCli(directory, ["main.ts"]) };
    };
    const NOTE =
      "src/env.d.ts:2 only declares __DEV__. If your build sets it, set it on globalThis in a file that is imported first.\n";
    const CONSTANT = "// Set by the build.\ndeclare const __DEV__: boolean;\n";

    describe.each([
      ["declare const", CONSTANT],
      ["declare var", "// Set by the build.\ndeclare var __DEV__: boolean;\n"],
      ["declare global", "declare global {\n    var __DEV__: boolean;\n}\nexport {};\n"],
    ])("with %s", (_name, declaration) => {
      it("after Node's own report of a script", () => {
        const runs = getRuns(declaration, 'console.log(__DEV__ ? "dev" : "prod");\n');
        expect(runs.node.status).toBe(1);
        expect(runs.cli.status).toBe(1);
        expect(runs.cli.stderr.endsWith(NOTE)).toBe(true);
        expect(getExit({ ...runs.cli, stderr: runs.cli.stderr.slice(0, -NOTE.length) })).toEqual(
          getExit(runs.node),
        );
      });

      it.each([
        [
          "while a module loads",
          'const mode = __DEV__ ? "dev" : "prod";\nexport const getMode = (isOn: boolean) => (isOn ? mode : "");\n',
          1,
        ],
        [
          "in a call",
          'export const getMode = (isOn: boolean) => (isOn && __DEV__ ? "dev" : "");\n',
          0,
        ],
      ])("where it throws %s", (_place, source, status) => {
        const runs = getRuns(declaration, source);
        expect(runs.node.status).toBe(status);
        expect(runs.cli.status).toBe(10);
        expect(runs.cli.stdout).toContain("__DEV__ is not defined");
        expect(runs.cli.stdout).not.toContain("env.d.ts");
        expect(runs.cli.stderr).toBe(NOTE);
      });
    });

    it.each([
      [
        "a step throws",
        "throws: ReferenceError: __DEV__",
        [],
        "let count = 0;\nexport const add = (by: 1 | 2) => {\n    count = count > 1 ? (__DEV__ ? 0 : 1) : count + by;\n};\n",
      ],
      [
        "a step throws under -strictThrows",
        "throws: __DEV__",
        ["-strictThrows"],
        "let count = 0;\nexport const add = () => {\n    count = count > 1 ? (__DEV__ ? 0 : 1) : count + 1;\n};\n",
      ],
      [
        "an async step rejects",
        "rejects: ReferenceError: __DEV__",
        [],
        "let count = 0;\nexport const add = async () => {\n    await null;\n    count = count > 1 ? (__DEV__ ? 0 : 1) : count + 1;\n};\n",
      ],
      [
        "a step leaves a promise rejected",
        "no handler: ReferenceError: __DEV__",
        [],
        "let count = 0;\nexport const add = () => {\n    if (count < 2) count++;\n    else void Promise.resolve().then(() => __DEV__);\n};\n",
      ],
    ])("where %s", (_name, shown, args, source) => {
      const directory = writeBundlerProject({ "src/env.d.ts": CONSTANT, "main.ts": source });
      const plain = runCli(directory, [...args, "main.ts"]);
      const tool = runCli(directory, ["-tool", ...args, "main.ts"]);
      expect(plain.stdout).toContain(`${shown} is not defined`);
      expect([plain.status, plain.stderr]).toEqual([14, NOTE]);
      expect([tool.status, tool.stderr]).toEqual([14, NOTE]);
      expect(plain.stdout + tool.stdout).not.toContain("only declares");
    });

    it.each([
      [
        "a caught error",
        'let mode = "none";\ntry {\n    mode = __DEV__ ? "dev" : "prod";\n}\ncatch { }\nexport const getMode = (isOn: boolean) => (isOn ? mode : "");\n',
        {},
      ],
      [
        "typeof",
        'export const getMode = (isOn: boolean) => (isOn && typeof __DEV__ !== "undefined" ? "dev" : "");\n',
        {},
      ],
      [
        "a constant that an earlier import sets",
        'import "./setup.ts";\nexport const getMode = (isOn: boolean) => (isOn && __DEV__ ? "dev" : "");\n',
        { "setup.ts": "Object.assign(globalThis, { __DEV__: true });\n" },
      ],
    ])("prints nothing for %s", (_name, source, files) => {
      const runs = getRuns(CONSTANT, source, files);
      expect([runs.node.status, runs.cli.status, runs.cli.stderr]).toEqual([0, 0, ""]);
    });

    it("prints nothing where the program throws an error of its own", () => {
      const runs = getRuns(
        "declare const size: number;\n",
        'export const add = (by: 0 | 1) => {\n    if (by) throw new Error("size is not defined");\n    return by;\n};\n',
      );
      expect([runs.node.status, runs.cli.status, runs.cli.stderr]).toEqual([0, 0, ""]);
    });

    it("prints a note that is still true where the program sets the name and throws the same text", () => {
      const directory = writeBundlerProject({
        "src/env.d.ts": "declare const size: number;\n",
        "setup.ts": "Object.assign(globalThis, { size: 1 });\n",
        "main.ts":
          'import "./setup.ts";\nlet count = 0;\nexport const add = () => {\n    if (count + size > 2) throw new Error("size is not defined");\n    count++;\n};\n',
      });
      const run = runCli(directory, ["-strictThrows", "main.ts"]);
      expect(run.stdout).toContain("add throws: size is not defined");
      expect([run.status, run.stderr]).toEqual([
        14,
        "src/env.d.ts:1 only declares size. If your build sets it, set it on globalThis in a file that is imported first.\n",
      ]);
    });

    it("prints nothing for a name that no file declares", () => {
      const runs = getRuns(CONSTANT, "console.log(missing);\n");
      expect(getExit(runs.node)[0]).toBe(1);
      expect(getExit(runs.cli)).toEqual(getExit(runs.node));
    });
  });

  describe("runs an angle-bracket type assertion as tsc compiles it in a project", () => {
    const getRun = (file: "main.ts" | "lib.ts", expected: number) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "tsconfig.json"),
        '{ "compilerOptions": { "module": "nodenext", "target": "esnext", "strict": true, "outDir": "out" } }\n',
      );
      const asserted = `const table = <Record<string, number>>{ a: ${expected} };\n`;
      writeFileSync(
        join(directory, "lib.ts"),
        `${file === "lib.ts" ? asserted : "const table = { a: 1 };\n"}export const a = table.a;\n`,
      );
      writeFileSync(
        join(directory, "main.ts"),
        `import { a } from "./lib.js";\n${file === "main.ts" ? asserted : "const table = { a };\n"}if (table.a !== 1) {\n    throw new Error("a");\n}\n`,
      );
      return runTscOutput(directory);
    };

    it.each(["main.ts", "lib.ts"] as const)("agrees with Node where %s holds it", (file) => {
      const [node, cli] = getRun(file, 1);
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    });

    it.each(["main.ts", "lib.ts"] as const)("rejects another result where %s holds it", (file) => {
      const [node, cli] = getRun(file, 2);
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });
  });

  describe("runs import = and export = as tsc compiles them", () => {
    const TSCONFIG =
      '{ "compilerOptions": { "module": "nodenext", "target": "esnext", "strict": true, "jsx": "react-jsx", "rewriteRelativeImportExtensions": true, "outDir": "out" } }\n';
    const write = (files: Readonly<Record<string, string>>) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      return directory;
    };
    const getSource = (name: string, base: string): Record<string, string> => {
      const check = `if (path.basename("/app/two") !== "${base}") {\n    throw new Error("another base");\n}\n`;
      if (name === "an import =")
        return { "main.ts": `import path = require("node:path");\n${check}` };
      if (name === "an import = beside an ES import") {
        return {
          "main.ts": `import posix from "node:path";\nimport path = require("node:path");\n${check}console.log(posix.sep);\n`,
        };
      }
      return {
        "lib.ts": `const base: string = "${base}";\nexport = { base };\n`,
        "main.ts": `import lib = require("${name === "an export =" ? "./lib.ts" : "./lib"}");\nif (lib.base !== "two") {\n    throw new Error("another base");\n}\n`,
      };
    };

    describe.each([
      ["in a CommonJS package", '{ "type": "commonjs" }\n'],
      ["where package.json names no type", "{}\n"],
    ])("%s", (_place, manifest) => {
      const getRun = (name: string, base: string) =>
        runTscOutput(
          write({
            ...getSource(name, base),
            "package.json": manifest,
            "tsconfig.json": TSCONFIG,
          }),
        );
      const names = [
        "an import =",
        "an import = beside an ES import",
        "an export =",
        "an export = loaded by a name without an extension",
      ];

      it.each(names)("agrees with Node on %s", (name) => {
        const [node, cli] = getRun(name, "two");
        expect(node[0]).toBe(0);
        expect(cli).toEqual(node);
      });

      it.each(names)("rejects another result of %s", (name) => {
        const [node, cli] = getRun(name, "three");
        expect(node[0]).toBe(1);
        expect(node[1]).toContain("Error: another base");
        expect(cli[0]).toBe(1);
        expect(cli[1]).toContain("Error: another base");
      });
    });

    it.each([
      ["import =", 'import path = require("node:path");\npath.sep;\n', "import equals declaration"],
      ["export =", "const two: number = 2;\nexport = two;\n", "export assignment"],
    ])("stops as Node does at an %s in an ES module", (_name, source, syntax) => {
      const directory = write({
        "main.ts": source,
        "package.json": '{ "type": "module" }\n',
        "tsconfig.json": TSCONFIG,
      });
      const message = `TypeScript ${syntax} is not supported in strip-only mode`;
      expect(runNode(directory, "main.ts").stderr).toContain(message);
      const run = runCli(directory, ["main.ts"]);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(message);
    });

    it("stops by name at an import = in a .tsx file of an ES module", () => {
      const directory = write({
        "main.tsx": 'import path = require("node:path");\npath.sep;\n',
        "package.json": '{ "type": "module" }\n',
      });
      const run = runCli(directory, ["main.tsx"]);
      expect(run.status).toBe(255);
      expect(run.stderr).toContain(
        "tla-ts can't run main.tsx, an ES module with an import = or export =",
      );
    });

    it.each([
      ["two", 0],
      ["three", 1],
    ])("runs an import = in a .tsx file with no tsconfig, where the base is %s", (base, status) => {
      const source = getSource("an import =", base)["main.ts"];
      const directory = write({ "main.tsx": source });
      const output = ts.transpileModule(source, {
        fileName: "main.tsx",
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
      });
      writeFileSync(join(directory, "out.cjs"), output.outputText);
      expect(runNode(directory, "out.cjs").status).toBe(status);
      const run = runCli(directory, ["main.tsx"]);
      expect(run.status).toBe(status);
      expect(`${run.stdout}${run.stderr}`).not.toContain("is not defined");
      expect(run.stderr.includes("Error: another base")).toBe(status === 1);
    });

    it.each([
      ["two", 0],
      ["three", 1],
    ])(
      "agrees with Node in a file that the project only imports, where the base is %s",
      (base, status) => {
        const [node, cli] = runTscOutput(
          write({
            ...getSource("an import =", base),
            "index.ts": 'import "./main.ts";\n',
            "package.json": '{ "type": "commonjs" }\n',
            "tsconfig.json": TSCONFIG.replace("{", '{ "files": ["index.ts"],'),
          }),
        );
        expect(node[0]).toBe(status);
        expect(cli[0]).toBe(status);
        expect(String(cli[1]).includes("Error: another base")).toBe(status === 1);
      },
    );

    it.each([
      [2, 0],
      [1, 10],
    ])("calls an exported function beside an import = with its typed values", (limit, status) => {
      const directory = write({
        "main.ts": `import path = require("node:path");\nexport const check = (value: 0 | 1) => {\n  if (path.basename("/app/two") === "two" && value >= ${limit}) throw new Error("above");\n  return value;\n};\n`,
        "package.json": '{ "type": "commonjs" }\n',
        "tsconfig.json": TSCONFIG,
      });
      const run = runCli(directory, ["-strictThrows", "main.ts"]);
      expect(run.status).toBe(status);
      expect(run.stdout.includes('[function |-> "check", arguments |-> <<1>>')).toBe(status === 10);
    });
  });

  describe("loads the TypeScript file that a require names in tsc's output", () => {
    const write = (specifier: string, file: string, base: string, project: string | undefined) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(join(directory, dirname(file)), { recursive: true });
      const files = {
        "package.json": '{ "type": "commonjs" }\n',
        "main.ts": `declare const require: (id: string) => { base: string };\nconst lib = require("${specifier}");\nif (lib.base !== "two") {\n    throw new Error("another base");\n}\n`,
        [file]: `declare const module: { exports: unknown };\nconst base: string = "${base}";\nmodule.exports = { base };\n`,
        ...(project === undefined
          ? {}
          : {
              "tsconfig.json": `{ "compilerOptions": { "target": "esnext", "strict": true, "types": [], "outDir": "out", ${project} }\n`,
            }),
      };
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      return directory;
    };
    const NODENEXT = '"module": "nodenext" }';
    const cases = [
      ["a name without an extension", "./lib", "lib.ts", NODENEXT],
      ["a .js name", "./lib.js", "lib.ts", NODENEXT],
      ["a .cjs name", "./lib.cjs", "lib.cts", NODENEXT],
      ["a directory", "./lib", "lib/index.ts", NODENEXT],
      [
        "a bundler project",
        "./lib",
        "lib.ts",
        '"module": "commonjs", "moduleResolution": "bundler" }',
      ],
    ];

    it.each(cases)("agrees with Node on %s", (_name, specifier, file, project) => {
      const [node, cli] = runTscOutput(write(specifier, file, "two", project));
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    });

    it.each(cases)("rejects another result of %s", (_name, specifier, file, project) => {
      const [node, cli] = runTscOutput(write(specifier, file, "three", project));
      expect(node[0]).toBe(1);
      expect(cli[0]).toBe(1);
      expect(cli[1]).toContain("Error: another base");
    });

    it("stops as Node does where the project leaves the file out", () => {
      const directory = write("./lib", "lib.ts", "two", `${NODENEXT}, "files": ["main.ts"]`);
      const [node, cli] = runTscOutput(directory);
      expect(node[0]).toBe(1);
      expect(node[1]).toContain("Error: Cannot find module './lib'");
      expect(cli[0]).toBe(1);
      expect(cli[1]).toContain("Error: Cannot find module './lib'");
    });

    it.each(["./lib", "./lib.d"])(
      "stops as Node does where %s has only declarations",
      (specifier) => {
        const directory = write(specifier, "lib.d.ts", "two", NODENEXT);
        writeFileSync(join(directory, "lib.d.ts"), "export const base: string;\n");
        const [node, cli] = runTscOutput(directory);
        expect(node[0]).toBe(1);
        expect(node[1]).toContain(`Error: Cannot find module '${specifier}'`);
        expect(cli[0]).toBe(1);
        expect(cli[1]).toContain(`Error: Cannot find module '${specifier}'`);
      },
    );

    it("stops as Node does with no tsconfig.json", () => {
      const directory = write("./lib", "lib.ts", "two", undefined);
      const run = runCli(directory, ["main.ts"]);
      expect(getExit(run)).toEqual(getExit(runNode(directory, "main.ts")));
      expect(run.stderr).toContain("Error: Cannot find module './lib'");
    });
  });

  describe("compiles a file that its tsconfig.json reaches only through an import", () => {
    const write = (
      config: string,
      options: { isImported: boolean },
      expected: string,
      source?: string,
    ) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(join(directory, "src/shapes"), { recursive: true });
      const files = {
        "package.json": '{ "type": "module" }\n',
        "tsconfig.json": `{ "compilerOptions": { "module": "nodenext", "target": "es2022", "strict": true, "outDir": "out", "rootDir": "src" }, ${config} }\n`,
        "src/index.ts": options.isImported ? 'import "./shapes/size.js";\n' : "export {};\n",
        "src/shapes/size.ts":
          source ??
          `enum Size {\n    Small = 1,\n    Large\n}\nif (Size.Large !== ${expected}) {\n    throw new Error("another size");\n}\n`,
      };
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      return directory;
    };
    const getListedFiles = (directory: string) => {
      const typescript = createRequire(import.meta.url).resolve("@typescript/typescript6");
      const run = spawnSync(
        process.execPath,
        [
          createRequire(typescript).resolve("@typescript/old/lib/tsc.js"),
          "-p",
          directory,
          "--listFiles",
          "--noEmit",
        ],
        { encoding: "utf8" },
      );
      return run.stdout.split("\n").map((line) => relative(realpathSync(directory), line));
    };
    const configs = [
      ["an include that leaves it out", '"include": ["src/*"]'],
      ["files", '"files": ["src/index.ts"]'],
      ["an exclude that names it", '"include": ["src"], "exclude": ["src/shapes"]'],
    ];

    it.each(configs)("agrees with tsc and Node on %s", (_name, config) => {
      const directory = write(config, { isImported: true }, "2");
      expect(getListedFiles(directory)).toContain("src/shapes/size.ts");
      const run = runCli(directory, ["src/shapes/size.ts"]);
      expect(getWarnedExit(run)).toEqual([0, ""]);
    });

    it.each(configs)("rejects another result with %s", (_name, config) => {
      const run = runCli(write(config, { isImported: true }, "3"), ["src/shapes/size.ts"]);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("Error: another size");
    });

    it.each(configs)("stops as Node does where no file imports it, with %s", (_name, config) => {
      const directory = write(config, { isImported: false }, "2");
      expect(getListedFiles(directory)).not.toContain("src/shapes/size.ts");
      const message = "TypeScript enum is not supported in strip-only mode";
      expect(runNode(directory, "src/shapes/size.ts").stderr).toContain(message);
      const run = runCli(directory, ["src/shapes/size.ts"]);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(message);
    });

    it("runs a decorated class", () => {
      const source =
        'const keep = (value: unknown, _context: unknown) => value as never;\nclass Box {\n    @keep getSize() {\n        return 2;\n    }\n}\nif (new Box().getSize() !== 2) {\n    throw new Error("another size");\n}\n';
      const directory = write('"include": ["src/*"]', { isImported: true }, "2", source);
      expect(getWarnedExit(runCli(directory, ["src/shapes/size.ts"]))).toEqual([0, ""]);
    });
  });

  describe("runs a file in a project that imports a name from itself", () => {
    const run = (file: string, rest: string) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      const files = {
        "package.json": '{ "type": "module" }\n',
        "tsconfig.json":
          '{ "compilerOptions": { "module": "nodenext", "target": "esnext", "strict": true, "jsx": "react-jsx", "rewriteRelativeImportExtensions": true, "outDir": "out" } }\n',
        [file]: `import { read } from "./${file}";\nread();\n${rest}`,
      };
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      const project = ts.getParsedCommandLineOfConfigFile(
        join(directory, "tsconfig.json"),
        {},
        { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
      );
      if (project === undefined) throw new Error("no project");
      ts.createProgram(project.fileNames, project.options).emit();
      return [runNode(directory, "out/main.js"), runCli(directory, [file])];
    };
    const cases = [
      ["a file that Node can strip", "main.ts", ""],
      ["a file with an enum", "main.ts", "enum Color {\n    Red\n}\n"],
      ["a .tsx file", "main.tsx", ""],
    ];

    it.each(cases)(
      "stops without a crash at a name that %s doesn't export",
      (_name, file, rest) => {
        const [node, cli] = run(file, rest);
        expect(node.status).toBe(1);
        expect(node.stderr).toContain("does not provide an export named 'read'");
        expect(cli.status).toBe(75);
        expect(`${cli.stdout}${cli.stderr}`).toContain(
          "tla-ts can't print what Node prints for this uncaught exception",
        );
      },
    );

    it.each(cases)("agrees with Node on a name that %s exports", (_name, file, rest) => {
      const [node, cli] = run(file, `${rest}function load() {}\nexport { load as read };\n`);
      expect(node.status).toBe(0);
      expect(cli.status).toBe(0);
    });
  });

  describe("elides the imports and exports that tsc's emit elides, where the project doesn't keep them", () => {
    const getSource = (expected: string) =>
      `import { type Shape } from "shapes";\nimport { getSize, Size } from "./lib.js";\ninterface Point {\n    x: number;\n}\nconst size: Size = getSize();\nconst shape: Shape = "square";\nif (shape + size !== "${expected}") {\n    throw new Error(shape + size);\n}\nexport { Point };\n`;
    const write = (source: string, options: string) => {
      const directory = join(copyFixtures("passing"), "app");
      const files = {
        "package.json": '{ "type": "module" }\n',
        "tsconfig.json": `{ "compilerOptions": { "module": "nodenext", "target": "esnext", "strict": true, "outDir": "out"${options} } }\n`,
        "node_modules/shapes/package.json":
          '{ "name": "shapes", "exports": { ".": { "types": "./index.d.ts" } } }\n',
        "node_modules/shapes/index.d.ts": "export type Shape = string;\n",
        "lib.ts": "export type Size = number;\nexport const getSize = (): Size => 2;\n",
        "main.ts": source,
      };
      for (const entry of Object.entries(files)) {
        mkdirSync(dirname(join(directory, entry[0])), { recursive: true });
        writeFileSync(join(directory, entry[0]), entry[1]);
      }
      return directory;
    };

    it("agrees with Node running tsc's output", () => {
      const directory = write(getSource("square2"), "");
      expect(runNode(directory, "main.ts").status).toBe(1);
      const [node, cli] = runTscOutput(directory);
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = runTscOutput(write(getSource("square3"), ""));
      expect(node[0]).toBe(1);
      expect(node[1]).toContain("Error: square2");
      expect(cli).toEqual(node);
    });

    describe.each([
      ["ES modules", "esnext", "bundler"],
      ["CommonJS", "commonjs", "node"],
    ])("in a package without a type, whose project writes %s", (_name, module, resolution) => {
      const writeTypeless = (expected: string, names: string) => {
        const directory = write(
          `import { Shape } from "./shape";\nimport { getSize, Size } from "./sizes";\nconst size: Size = getSize();\nconst shape: Shape = { name: "square" };\nif (shape.name + size !== "${expected}") {\n    throw new Error(shape.name + size);\n}\n`,
          "",
        );
        writeFileSync(join(directory, "package.json"), "{}\n");
        writeFileSync(
          join(directory, "tsconfig.json"),
          `{ "compilerOptions": { "module": "${module}", "moduleResolution": "${resolution}", "target": "esnext", "outDir": "out", "ignoreDeprecations": "6.0" } }\n`,
        );
        writeFileSync(
          join(directory, "shape.ts"),
          "export interface Shape {\n    name: string;\n}\n",
        );
        writeFileSync(join(directory, "sizes.ts"), `export { ${names} } from "./lib";\n`);
        writeFileSync(join(directory, "out.cjs"), 'require("./out/main.js");\n');
        return directory;
      };
      const getRuns = (directory: string) => {
        const project = ts.getParsedCommandLineOfConfigFile(
          join(directory, "tsconfig.json"),
          { module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10 },
          { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
        );
        if (project === undefined) throw new Error("no project");
        expect(ts.createProgram(project.fileNames, project.options).emit().emitSkipped).toBe(false);
        return { node: runNode(directory, "out.cjs"), cli: runCli(directory, ["main.ts"]) };
      };

      it.each(["getSize, Size", "getSize, type Size"])(
        "agrees with Node running tsc's output of a re-export of %s",
        (names) => {
          const directory = writeTypeless("square2", names);
          expect(runNode(directory, "main.ts").status).toBe(1);
          const runs = getRuns(directory);
          expect(getExit(runs.node)).toEqual([0, ""]);
          expect(runs.cli.status).toBe(0);
        },
      );

      it("rejects another result", () => {
        const runs = getRuns(writeTypeless("square3", "getSize, Size"));
        expect(runs.node.status).toBe(1);
        expect(runs.node.stderr).toContain("Error: square2");
        expect(runs.cli.status).toBe(1);
        expect(runs.cli.stderr).toContain("Error: square2");
      });
    });

    it("prints Node's error where the package is CommonJS", () => {
      const directory = write(
        'import { Size } from "./lib.js";\nconst size: Size = 2;\nif (size !== 2) throw new Error("size");\n',
        "",
      );
      writeFileSync(join(directory, "package.json"), '{ "type": "commonjs" }\n');
      const node = runNode(directory, "main.ts");
      expect(node.stderr).toContain("Cannot use import statement outside a module");
      const cli = runCli(directory, ["main.ts"]);
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain("Cannot use import statement outside a module");
    });

    it("keeps them as tsc does where the project sets verbatimModuleSyntax", () => {
      const directory = write(
        'import { type Shape } from "shapes";\nconst shape: Shape = "square";\nexport { shape };\n',
        ', "verbatimModuleSyntax": true',
      );
      const [node, cli] = runTscOutput(directory);
      expect(node[0]).toBe(1);
      expect(node[1]).toContain("ERR_PACKAGE_PATH_NOT_EXPORTED");
      expect(cli).toEqual(node);
    });

    const getReexport = (expected: string) =>
      `import { getSize } from "./sizes.js";\nif (getSize() !== ${expected}) {\n    throw new Error("size");\n}\nexport {};\n`;
    const writeReexport = (expected: string, options: string) => {
      const directory = write(getReexport(expected), options);
      writeFileSync(join(directory, "sizes.ts"), 'export { getSize } from "./lib.js";\n');
      return directory;
    };

    it("loads a re-export where the project isolates modules", () => {
      const [node, cli] = runTscOutput(writeReexport("2", ', "isolatedModules": true'));
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    });

    it("rejects another result of a re-export", () => {
      const [node, cli] = runTscOutput(writeReexport("3", ', "isolatedModules": true'));
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    describe("keeps a const enum of a file that re-exports a value, where the project doesn't isolate modules", () => {
      const writeEnum = (names: string, expected: number) => {
        const directory = write(
          `import { getSize, Kind } from "./${names}.js";\nconst kind: number = Kind.First * getSize();\nif (kind !== ${expected}) {\n    throw new Error("kind " + kind);\n}\n`,
          "",
        );
        writeFileSync(
          join(directory, "kinds.ts"),
          'export { getSize } from "./lib.js";\nexport const enum Kind {\n    First = 1,\n    Second = 2,\n}\n',
        );
        writeFileSync(join(directory, "names.ts"), 'export { getSize, Kind } from "./kinds.js";\n');
        return directory;
      };

      it.each(["kinds", "names"])(
        "agrees with Node running tsc's output through %s.ts",
        (names) => {
          const [node, cli] = runTscOutput(writeEnum(names, 2));
          expect(node).toEqual([0, ""]);
          expect(cli).toEqual(node);
        },
      );

      it("rejects another value", () => {
        const [node, cli] = runTscOutput(writeEnum("kinds", 3));
        expect(node[0]).toBe(1);
        expect(node[1]).toContain("Error: kind 2");
        expect(cli).toEqual(node);
      });
    });

    describe("loads a type's and a value's re-export as tsc's emit of the project does, where the project doesn't isolate modules", () => {
      const writeTypeReexport = (expected: string) => {
        const directory = writeReexport(expected, "");
        writeFileSync(join(directory, "sizes.ts"), 'export { getSize, Size } from "./lib.js";\n');
        return directory;
      };

      it("agrees with Node running tsc's output", () => {
        const directory = writeTypeReexport("2");
        expect(runNode(directory, "main.ts").status).toBe(1);
        const [node, cli] = runTscOutput(directory);
        expect(node).toEqual([0, ""]);
        expect(cli).toEqual(node);
      });

      it("rejects another result", () => {
        const [node, cli] = runTscOutput(writeTypeReexport("3"));
        expect(node[0]).toBe(1);
        expect(cli).toEqual(node);
      });
    });
  });

  describe("loads files that only export * as tsc's emit of the project does", () => {
    const writeStars = (expected: number, options: string) =>
      writeBundlerProject({
        "tsconfig.json": `{ "compilerOptions": { "strict": true, "rootDir": ".", "outDir": "out", ${options} } }\n`,
        "node_modules/shapes/package.json":
          '{ "name": "shapes", "exports": { ".": { "types": "./index.d.ts", "default": "./index.js" } } }\n',
        "node_modules/shapes/index.d.ts": "export type Shape = string;\n",
        "node_modules/shapes/index.js": "export {};\n",
        "sizes.ts":
          'import type { Size } from "./index.ts";\nexport type Kind = "small" | "large";\nexport const getSize = (): Size => 2;\n',
        "types.ts": "export type Size = number;\n",
        "index.ts":
          '// The model\'s names.\nexport * from "./sizes.ts";\nexport * from "./types.ts";\nexport * from "shapes";\nexport * as sizes from "./sizes.ts";\nexport type * as kinds from "./sizes.ts";\nexport type { Shape as Outline } from "shapes";\n',
        "main.ts": `import * as all from "./index.ts";\nconst total = all.getSize() + all.sizes.getSize() + Object.keys(all).length;\nif (total !== ${expected}) {\n    throw new Error("total " + total);\n}\n`,
      });

    describe.each([
      [
        "rewrites its specifiers",
        '"module": "nodenext", "target": "esnext", "rewriteRelativeImportExtensions": true',
      ],
      [
        "writes ES2015 modules",
        '"module": "es2015", "target": "es2015", "moduleResolution": "bundler", "rewriteRelativeImportExtensions": true',
      ],
    ])("where the project %s", (_name, options) => {
      it("agrees with Node running tsc's output", () => {
        const [node, cli] = runTscOutput(writeStars(6, options));
        expect(node).toEqual([0, ""]);
        expect(cli).toEqual(node);
      });

      it("rejects another result", () => {
        const [node, cli] = runTscOutput(writeStars(7, options));
        expect(node[0]).toBe(1);
        expect(node[1]).toContain("Error: total 6");
        expect(cli).toEqual(node);
      });
    });
  });

  describe.each([
    ["isolated declarations", { declaration: true, isolatedDeclarations: true }],
    ["Node10 resolution", { moduleResolution: "node" }],
    ["downlevel iteration", { downlevelIteration: true }],
    ["a base URL", { baseUrl: "." }],
    ["disabled ES module interop", { esModuleInterop: false }],
  ])("compiles JSX in a project with %s", (_value, options) => {
    it.each(["p(1)", "p(2)"])("agrees with Node for expected value %s", (expected) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      writeFileSync(
        join(directory, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            jsx: "react",
            jsxFactory: "h",
            module: "esnext",
            target: "esnext",
            ...options,
          },
          include: ["*"],
        }),
      );
      writeFileSync(
        join(directory, "view.tsx"),
        `const h = (type: string, props: unknown, ...children: unknown[]): string => type + "(" + children.join(",") + ")";\nconst view: string = <p>{1}</p>;\nif (view !== "${expected}") throw new Error(view);\n`,
      );
      const project = ts.getParsedCommandLineOfConfigFile(
        join(directory, "tsconfig.json"),
        {},
        { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
      );
      if (project === undefined) throw new Error("no project");
      expect(ts.createProgram(project.fileNames, project.options).emit().emitSkipped).toBe(false);
      const node = runNode(directory, "view.js");
      expect(node.status).toBe(expected === "p(1)" ? 0 : 1);
      expect(getExit(runCli(directory, ["view.tsx"]))).toEqual(
        getExit(node).map((part) =>
          typeof part === "string" ? part.replaceAll("/view.js", "/view.tsx") : part,
        ),
      );
    });
  });

  it.each([
    ["a missing inherited config", '{"extends":"./missing.json","include":["main.tsx"]}'],
    ["an invalid compiler option", '{"compilerOptions":{"jsx":"invalid"}}'],
    ["invalid JSON", '{"compilerOptions":{"jsx":"react"'],
  ])("reports TypeScript's config diagnostic for %s", (_value, config) => {
    const directory = join(realpathSync(copyFixtures("passing")), "app");
    mkdirSync(directory);
    writeFileSync(join(directory, "main.tsx"), "const value = 1;\n");
    const configPath = join(directory, "tsconfig.json");
    writeFileSync(configPath, config);
    const project = ts.getParsedCommandLineOfConfigFile(
      configPath,
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
    );
    if (project === undefined) throw new Error("no project");
    const diagnostic = ts.getConfigFileParsingDiagnostics(project)[0];
    expect(diagnostic).toBeDefined();
    const result = runCli(directory, ["main.tsx"]);
    expect(result.status).toBe(255);
    expect(result.stderr).toContain(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    writeFileSync(configPath, '{"compilerOptions":{"jsx":"react"}}');
    expect(getExit(runCli(directory, ["main.tsx"]))).toEqual([0, ""]);
  });

  it.skip("checks a file of a project with the project's tsconfig.json", () => {
    const result = runCli(copyFixtures("project"), ["counter.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("4 distinct states found");
  });

  it.skip("checks a project whose declaration files import Node's built-in modules", () => {
    const directory = copyFixtures("project");
    const types = join(directory, "types/host");
    mkdirSync(types, { recursive: true });
    writeFileSync(
      join(types, "events.d.ts"),
      'declare module "node:events" {\n  export class EventEmitter {}\n}\n',
    );
    writeFileSync(
      join(types, "index.d.ts"),
      '/// <reference path="./events.d.ts" />\nimport type { EventEmitter } from "node:events";\n\nexport type HostEmitter = EventEmitter;\n',
    );
    writeFileSync(
      join(directory, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          lib: ["esnext"],
          types: ["host"],
          typeRoots: ["./types"],
          paths: { "@limits/*": ["./limits/*"] },
        },
        include: ["*.ts", "limits/*.ts"],
      }),
    );
    const result = runCli(directory, ["counter.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("4 distinct states found");
  });

  it.skip("stops where a model reads a name that only a declaration file gives", () => {
    const directory = copyFixtures("project");
    writeFileSync(join(directory, "host.d.ts"), "declare const hostLimit: number;\n");
    writeFileSync(
      join(directory, "host.ts"),
      '/// <reference path="./host.d.ts" />\nlet count = 0;\n\nexport const tick = () => {\n  count = hostLimit;\n};\n',
    );
    const result = runCli(directory, ["host.ts"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "host.ts:5:11 tla-ts can't run hostLimit, which only a declaration gives",
    );
  });

  it.skip("stops where a model reads a global that the rest of its project declares", () => {
    const directory = copyFixtures("project");
    writeFileSync(join(directory, "environment.d.ts"), "declare const hostLimit: number;\n");
    writeFileSync(
      join(directory, "host.ts"),
      "let count = 0;\n\nexport const tick = () => {\n  count = hostLimit;\n};\n",
    );
    const result = runCli(directory, ["host.ts"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "host.ts:4:11 tla-ts can't run hostLimit, which only a declaration gives",
    );
  });

  it.skip("checks a file of a project where a file it doesn't import has type errors", () => {
    const directory = copyFixtures("project");
    writeFileSync(join(directory, "broken.ts"), 'export const limit: number = "three";\n');
    const result = runCli(directory, ["counter.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("4 distinct states found");
  });

  it("prints a counterexample as TLC does and exits with TLC's code", () => {
    const result = runCli(copyFixtures("failing"), ["overdraft.ts"]);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain("Error: Invariant noOverdraft is violated.");
    expect(result.stdout).toContain("balances = [alice |-> 6, bob |-> -2]");
  });

  it("prints a model's frame with -frame, whose calls Node replays without a violation", () => {
    const directory = copyFixtures("passing");
    expect(runCli(directory, ["counter.ts"]).stdout).not.toContain("MODULE Frame");
    const result = runCli(directory, ["-frame", "counter.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No error has been found.");
    expect(getFrame(result.stdout)).toEqual({ step: "tick", values: [], check: "isBounded" });
    expect(isViolatedInNode(directory, "counter.ts", 5, result.stdout)).toBe("false");
  });

  it("prints the frame of a model whose check fails, whose calls Node replays to the violation", () => {
    const directory = copyFixtures("failing");
    const result = runCli(directory, ["-frame", "overdraft.ts"]);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain("Error: Invariant noOverdraft is violated.");
    expect(getFrame(result.stdout).values).toEqual([
      ["alice", "bob"],
      ["alice", "bob"],
    ]);
    expect(isViolatedInNode(directory, "overdraft.ts", 1, result.stdout)).toBe("false");
    expect(isViolatedInNode(directory, "overdraft.ts", 2, result.stdout)).toBe("true");
  });

  it.each([
    [
      "an alias",
      "const ref = state;\n  if (ref.n >= 4) return ref.n;\n  ref.n += by;\n  return ref.n;",
    ],
    [
      "a destructured alias",
      "const { box } = state;\n  if (box.n >= 4) return box.n;\n  box.n += by;\n  return box.n;",
    ],
  ])(
    "frames a function that writes state through %s and returns a value as an action",
    (_kind, body) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "bump.ts"),
        `let state = { n: 0, box: { n: 0 } };\nexport const bump = (by: 1 | 2): number => {\n  ${body}\n};\nexport const belowFour = () => state.n + state.box.n < 4;\n`,
      );
      writeFileSync(
        join(directory, "run.ts"),
        'import { belowFour, bump } from "./bump.ts";\nconsole.log(belowFour(), bump(2), belowFour(), bump(2), belowFour());\n',
      );
      expect(runNode(directory, "run.ts").stdout).toBe("true 2 true 4 false\n");
      const result = runCli(directory, ["-frame", "bump.ts"]);
      expect(getFrame(result.stdout)).toEqual({
        step: "bump",
        values: [[null, null]],
        check: "belowFour",
      });
      expect(result.stdout).toContain("Error: Invariant belowFour is violated.");
      expect(result.status).toBe(12);
    },
  );

  describe("calls in every state an export that reaches state only through a file it imports", () => {
    const checkStep = (step: string) => {
      const directory = writeBundlerProject({
        "queue.ts": `export const inbox: number[] = [];
export const outbox: number[] = [];
export const move = () => {
  if (inbox.length > 0) outbox.push(inbox.shift()!);
  return outbox.length;
};
export const moveLater = async () => {
  await null;
  move();
};
export const readFirst = () => {
  if (inbox.length > 0) (undefined as unknown as number[]).push(1);
  return 0;
};
`,
        "middle.ts": 'import { move } from "./queue";\nexport const moveOne = () => move();\n',
        "main.ts": `import * as queue from "./queue";
import { inbox, move, moveLater, outbox, readFirst } from "./queue";
import { moveOne } from "./middle";
let isStarted = false;
let isDone = false;
export const start = () => {
  if (isStarted) return;
  isStarted = true;
  inbox.push(1);
};
export const step = ${step};
export const finish = () => {
  if (outbox.length > 0) isDone = true;
};
export const neverFinishes = () => !isDone;
`,
      });
      return runCli(directory, ["main.ts"]);
    };

    it.each([
      ["a function that returns a value", "() => move()"],
      ["a member of a namespace", "() => queue.move()"],
      ["a function of a second file", "() => moveOne()"],
      ["an async function", "async () => { await moveLater(); }"],
    ])("finds the step that calls %s", (_name, step) => {
      const result = checkStep(step);
      expect(result.stdout).toContain("Error: Invariant neverFinishes is violated.");
      expect(
        [...result.stdout.matchAll(/^State \d+: <(\w+) line /gm)].map((state) => state[1]),
      ).toEqual(["start", "step", "finish"]);
      expect(result.status).toBe(12);
    });

    it("finds a call that throws a TypeError in a later state", () => {
      expect(checkStep("() => readFirst()").stdout).toContain(
        "TypeError: Cannot read properties of undefined (reading 'push')",
      );
    });
  });

  it("checks TypeScript and TLA+ files together", () => {
    const directory = copyFixtures("failing");
    cpSync(join(FIXTURES, "../examples/hour-clock"), directory, { recursive: true });
    const result = runCli(directory, ["HourClock.tla", "overdraft.ts"]);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain("Checking HourClock.tla with HourClock.cfg");
    expect(result.stdout).toContain("Checking overdraft.ts");
  });

  const getStableOutput = (stdout: string) =>
    stdout
      .split("\n")
      .filter((line) => !/seed|^Starting|^Finished|\d{4}-\d\d-\d\d \d\d:/.test(line))
      .join("\n");

  it("checks files that import the same module, in one run, as it checks each alone", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "shared.ts"),
      "export const limits = { low: 0, high: 3 };\nexport const clamp = (value: number) => Math.min(Math.max(value, limits.low), limits.high);\n",
    );
    writeFileSync(
      join(directory, "rising.ts"),
      'import { clamp, limits } from "./shared.ts";\nlet level = 0;\nexport const rise = () => {\n  level = clamp(level + 1);\n};\nexport const isWithin = () => level <= limits.high;\n',
    );
    writeFileSync(
      join(directory, "falling.ts"),
      'import { clamp, limits } from "./shared.ts";\nlet level = 3;\nexport const fall = () => {\n  level = clamp(level - 2);\n};\nexport const isAbove = () => level > limits.low;\n',
    );
    const options = ["-noGenerateSpecTE", "-fp", "0"];
    const together = runCli(directory, [...options, "rising.ts", "falling.ts"]);
    const rising = runCli(directory, [...options, "rising.ts"]);
    const falling = runCli(directory, [...options, "falling.ts"]);
    expect(rising.status).toBe(0);
    expect(falling.status).toBe(12);
    expect(together.status).toBe(12);
    expect(getStableOutput(together.stdout)).toBe(
      getStableOutput(
        `Checking rising.ts\n${rising.stdout}\nChecking falling.ts\n${falling.stdout}`,
      ),
    );
  });

  it("reports a file that doesn't compile and checks the rest", () => {
    const directory = copyFixtures("failing");
    writeFileSync(
      join(directory, "broken.ts"),
      'const object = { __proto__: null, "__proto__": null };\n',
    );
    const result = runCli(directory, ["broken.ts", "overdraft.ts"]);
    expect(result.stdout).toContain("Checking broken.ts\n");
    expect(result.stderr).toContain(
      "TlaTypeScriptError: broken.ts:1:1 SyntaxError: Duplicate __proto__ fields are not allowed in object literals",
    );
    expect(result.stdout).toContain("Error: Invariant noOverdraft is violated.");
    expect(result.status).not.toBe(0);
  });

  it("checks a TypeScript file with the config -config names", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "small.cfg"), "INIT Init\nNEXT Next\nINVARIANT IsSmall\n");
    const result = runCli(directory, ["counter.ts", "-config", "small.cfg"]);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain(
      "Error: The invariant IsSmall specified in the configuration file",
    );
  });

  it("checks a TypeScript file beside a spec of its module's name", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "Counter.tla"), "---- MODULE Counter ----\n====\n");
    writeFileSync(join(directory, "Counter.cfg"), "INIT Missing\n");
    const result = runCli(directory, ["counter.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("4 distinct states found");
    expect(readFileSync(join(directory, "Counter.tla"), "utf8")).toBe(
      "---- MODULE Counter ----\n====\n",
    );
  });

  // Skipped until JS.tla prints what Node prints for an error that nothing catches, as above.
  it.skip("checks a helper that calls itself with the function that it takes", () => {
    const directory = copyFixtures("passing");
    const getSource = (expected: number) =>
      `function sumBy(xs: number[], f: (x: number) => number, i: number): number {\n  return i < xs.length ? f(xs[i]) + sumBy(xs, f, i + 1) : 0;\n}\nconst seen = sumBy([1, 2, 3], (x) => x * x, 0);\nif (seen !== ${expected}) throw new Error("seen " + seen);\n`;
    writeFileSync(join(directory, "sum.ts"), getSource(14));
    const result = runCli(directory, ["sum.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    writeFileSync(join(directory, "wrong.ts"), getSource(15));
    const wrong = runCli(directory, ["wrong.ts"]);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("Error: seen 14");
  });

  it.each(["ts", "mts", "cts", "js", "mjs", "cjs"])(
    "exits with Node's code and stderr where a .%s file leaves an error uncaught",
    (extension) => {
      const directory = copyFixtures("passing");
      const annotation = extension.endsWith("ts") ? ": number" : "";
      const getScript = (limit: number) =>
        `const total${annotation} = [1].length;\nif (total !== ${limit}) throw new RangeError("total " + total);\n`;
      writeFileSync(join(directory, `uncaught.${extension}`), getScript(2));
      const result = runCli(directory, [`uncaught.${extension}`]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, `uncaught.${extension}`)));
      expect(result.status).toBe(1);
      writeFileSync(join(directory, `caught.${extension}`), getScript(1));
      expect(getExit(runCli(directory, [`caught.${extension}`]))).toEqual([0, ""]);
    },
  );

  it.each(["ts", "mts", "cts", "js", "mjs", "cjs"])(
    "exits with Node's code and stderr where a .%s file throws an error of JSON.parse again",
    (extension) => {
      const directory = copyFixtures("passing");
      const getScript = (isThrown: boolean) =>
        `try {\n  JSON.parse('\\t{"a" 1}');\n} catch (error) {\n  if (${isThrown}) throw error;\n}\n`;
      writeFileSync(join(directory, `uncaught.${extension}`), getScript(true));
      const result = runCli(directory, [`uncaught.${extension}`]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, `uncaught.${extension}`)));
      expect(result.status).toBe(1);
      writeFileSync(join(directory, `caught.${extension}`), getScript(false));
      expect(getExit(runCli(directory, [`caught.${extension}`]))).toEqual([0, ""]);
    },
  );

  // A syntax error stops tla-ts at the place in the file that Node's caret points at.
  it.each(["ts", "mts", "cts", "js", "mjs", "cjs"])(
    "places a syntax error in a .%s file where Node places it",
    (extension) => {
      const directory = copyFixtures("passing");
      const file = `syntax.${extension}`;
      writeFileSync(join(directory, file), "const a = 1;\nconst b = ;\n");
      const node = runNode(directory, file);
      expect(node.stderr).toMatch(
        new RegExp(`${file}:2\\n(?:const a = 1;\\n)?const b = ;\\n {10}\\^\\n`),
      );
      expect(getExit(runCli(directory, [file]))).toEqual([
        255,
        `TlaTypeScriptError: ${file}:2:11 Expression expected.\n`,
      ]);
      writeFileSync(join(directory, file), "const a = 1;\nconst b = a;\n");
      expect(runNode(directory, file).status).toBe(0);
      expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
    },
  );

  it("places a type on the first line of a CommonJS file where tsc places it", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "typed.cjs"), "const limit: number = 3;\nconsole.log(limit);\n");
    expect(getExit(runCli(directory, ["typed.cjs"]))).toEqual([
      255,
      "TlaTypeScriptError: typed.cjs:1:14 Type annotations can only be used in TypeScript files.\n",
    ]);
  });

  it("places a syntax error on the first line of a CommonJS file where Node places it", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), '{ "type": "commonjs" }\n');
    writeFileSync(join(directory, "dep.cjs"), "exports.v = 1;\n");
    writeFileSync(join(directory, "first.js"), 'super.v = require("./dep.cjs").v;\n');
    expect(runNode(directory, "first.js").stderr).toContain(
      `${join(realpathSync(directory), "first.js")}:1\nsuper.v = require("./dep.cjs").v;\n^^^^^\n\nSyntaxError: 'super' keyword unexpected here`,
    );
    expect(getExit(runCli(directory, ["first.js"]))).toEqual([
      255,
      "TlaTypeScriptError: first.js:1:1 SyntaxError: 'super' keyword unexpected here\n",
    ]);
  });

  it.each([
    ["main.js", { "package.json": '{ "type": "commonjs" }\n', "main.js": 'import "./dep.cjs";\n' }],
    ["main.cjs", { "main.cjs": "const v = 1;\n\texport { v };\n" }],
    ["main.cts", { "main.cts": "const n: number = 1;\nexport const m: number = n;\n" }],
    ["main.cjs", { "main.cjs": "#!/usr/bin/env node\nconst v = `\n${1}`; export default v;\n" }],
    ["main.cjs", { "main.cjs": "await 1;\n" }],
  ])(
    "fails as Node does where it fails to load %s's ES module syntax as CommonJS",
    (entry, files) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dep.cjs"), "exports.v = 1;\n");
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      const node = runNode(directory, entry);
      expect(node.stderr).toMatch(/^\(node:\d+\) Warning: Failed to load the ES module: /);
      expect(getWarnedExit(runCli(directory, [entry]))).toEqual(getWarnedExit(node));
    },
  );

  it.each([["main.mjs", { "main.mjs": 'import "./dep.cjs";\n', "dep.cjs": "await 1;\n" }]])(
    "stops where Node warns that it failed to load %s's ES module syntax as CommonJS",
    (entry, files) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dep.cjs"), "exports.v = 1;\n");
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      expect(runNode(directory, entry).stderr).toMatch(
        /^\(node:\d+\) Warning: Failed to load the ES module: /,
      );
      const result = runCli(directory, [entry]);
      expect(result.status).toBe(255);
      expect(result.stderr).toMatch(
        /^TlaTypeScriptError: tla-ts can't print the warning, with Node's process id, that Node prints where it fails to load the ES module \S+ as CommonJS\n$/,
      );
    },
  );

  describe("loads a CommonJS file of ES module syntax where its require runs", () => {
    const getDirectory = (main: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{ "type": "commonjs" }\n');
      writeFileSync(join(directory, "dep.js"), "const module = 1;\n");
      writeFileSync(join(directory, "main.js"), main);
      return directory;
    };

    it("stops where the require runs", () => {
      const directory = getDirectory('try {\n  require("./dep.js");\n} catch {}\n');
      expect(runNode(directory, "main.js").stderr).toMatch(
        /^\(node:\d+\) Warning: Failed to load the ES module: /,
      );
      const result = runCli(directory, ["main.js"]);
      expect(result.stdout).toContain("tla-ts can't load the module ./dep.js");
    });

    it("fails as Node does where the program throws before the require", () => {
      const directory = getDirectory('throw new RangeError("first");\nrequire("./dep.js");\n');
      const node = runNode(directory, "main.js");
      expect(node.stderr).toContain("RangeError: first");
      expect(getExit(runCli(directory, ["main.js"]))).toEqual(getExit(node));
    });
  });

  it.each(["const require = 1;", "let module = 1;", "class exports {}"])(
    "runs a file of no type as an ES module where %s fails to compile as CommonJS",
    (declaration) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "detected.js"),
        `${declaration}\nif (typeof __filename !== "undefined") throw new Error("CommonJS");\n`,
      );
      const node = runNode(directory, "detected.js");
      expect(node.status).toBe(0);
      expect(getExit(runCli(directory, ["detected.js"]))).toEqual(getExit(node));
    },
  );

  describe.each([
    [
      "main.js",
      "{}\n",
      (two: string) => `export {};\nif (1 + 1 !== ${two}) throw new Error("two");\n`,
    ],
    [
      "main.js",
      '{ "type": "other" }\n',
      (two: string) => `import "./dep.mjs";\nif (1 + 1 !== ${two}) throw new Error("two");\n`,
    ],
    [
      "main.ts",
      "{}\n",
      (two: string) =>
        `const n: number = 1;\nexport {};\nif (n + 1 !== ${two}) throw new Error("two");\n`,
    ],
    [
      "main.js",
      "{}\n",
      (two: string) =>
        `import { v } from "./same.js";\nif (v + 1 !== ${two}) throw new Error("two");\n`,
    ],
  ])(
    "prints the warning that Node prints where %s's package.json names no type, once for it",
    (entry, manifest, getScript) => {
      const getRun = (two: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "dep.mjs"), "export const v = 1;\n");
        writeFileSync(join(directory, "same.js"), 'import "./other.js";\nexport const v = 1;\n');
        writeFileSync(join(directory, "other.js"), "export {};\n");
        writeFileSync(join(directory, "package.json"), manifest);
        writeFileSync(join(directory, entry), getScript(two));
        const shown = (result: ReturnType<typeof runNode>) =>
          getExit(result).map((part) =>
            typeof part === "string" ? part.replace(/^\(node:\d+\) /, "(node) ") : part,
          );
        return [shown(runNode(directory, entry)), shown(runCli(directory, [entry]))];
      };

      it("agrees with Node", () => {
        const [node, cli] = getRun("2");
        expect(node[0]).toBe(0);
        expect(node[1]).toMatch(/^\(node\) \[MODULE_TYPELESS_PACKAGE_JSON\] Warning: /);
        expect(cli).toEqual(node);
      });

      it("rejects another result", () => {
        const [node, cli] = getRun("3");
        expect(node[0]).toBe(1);
        expect(node[1]).toMatch(/^\(node\) \[MODULE_TYPELESS_PACKAGE_JSON\][^]*\nError: two\n/);
        expect(cli).toEqual(node);
      });
    },
  );

  describe("fails as Node does at an import of an extensionless name from main.ts, whose package.json names no type", () => {
    const getRun = (specifier: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), "{}\n");
      writeFileSync(join(directory, "other.ts"), "export const two = 2;\n");
      writeFileSync(
        join(directory, "main.ts"),
        `import { two } from "${specifier}";\nexport const isTwo = () => two === 2;\n`,
      );
      return [
        getWarnedExit(runNode(directory, "main.ts")),
        getWarnedExit(runCli(directory, ["main.ts"])),
      ];
    };

    it("agrees with Node", () => {
      const [node, cli] = getRun("./other");
      expect(node[0]).toBe(1);
      expect(node[1]).toMatch(/^\(node\) \[MODULE_TYPELESS_PACKAGE_JSON\][^]*ERR_MODULE_NOT_FOUND/);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun("./another");
      expect(cli).toEqual(node);
      expect(cli).not.toEqual(getRun("./other")[1]);
    });
  });

  describe.each([
    [
      "the entry's own package.json",
      {
        "package.json": "{}\n",
        "main.js":
          'import "./sub/near.js";\nimport { v } from "./dep.js";\nif (v !== 1) throw new Error("v");\n',
        "sub/near.js": 'import "./far.js";\n',
      },
      ["sub/far.js", "dep.js"],
    ],
    [
      "another package.json, once for it, where it loads its first module",
      {
        "main.mjs":
          'import "./a.mjs";\nimport { v } from "./lib/dep.js";\nif (v !== 1) throw new Error("v");\n',
        "a.mjs": 'import "./lib/first.js";\nimport "./other/far.js";\n',
        "lib/package.json": "{}\n",
        "lib/first.js": "export {};\n",
        "other/package.json": "{}\n",
      },
      ["other/far.js", "lib/dep.js"],
    ],
  ])("links as Node does where a module of %s names no type", (_value, files, modules) => {
    const getRun = (missing: string) => {
      const directory = copyFixtures("passing");
      const written = Object.entries(files).concat(
        modules.flatMap((name) => (name === missing ? [] : [[name, "export const v = 1;\n"]])),
      );
      for (const [name, text] of written) {
        mkdirSync(dirname(join(directory, name)), { recursive: true });
        writeFileSync(join(directory, name), text);
      }
      const entry = Object.keys(files).find((name) => name.startsWith("main.")) ?? "";
      return [getWarnedExit(runNode(directory, entry)), getWarnedExit(runCli(directory, [entry]))];
    };

    it.each(modules)("fails as Node does where %s isn't there", (missing) => {
      const [node, cli] = getRun(missing);
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    it("runs as Node does where every module is there", () => {
      const [node, cli] = getRun("");
      expect(node[0]).toBe(0);
      expect(node[1]).toMatch(/^\(node\) \[MODULE_TYPELESS_PACKAGE_JSON\] Warning: /);
      expect(cli).toEqual(node);
    });
  });

  it.each(["dep.js", "dep/"])(
    "fails as Node does where an entry of no type imports %s, which isn't there",
    (specifier) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), "{}\n");
      mkdirSync(join(directory, "dep"));
      writeFileSync(join(directory, "dep/index.js"), "export const v = 1;\n");
      writeFileSync(join(directory, "main.js"), `import { v } from "./${specifier}";\n`);
      const node = runNode(directory, "main.js");
      expect(node.stderr).toMatch(/\nError \[ERR_(MODULE_NOT_FOUND|UNSUPPORTED_DIR_IMPORT)\]: /);
      expect(getWarnedExit(runCli(directory, ["main.js"]))).toEqual(getWarnedExit(node));
    },
  );

  it.each([["main.cjs", { "package.json": "{}\n", "main.cjs": 'import("./dep.js");\n' }]])(
    "stops where Node warns that the package.json of a module that %s imports names no type",
    (entry, files) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dep.mjs"), "export const v = 1;\n");
      writeFileSync(join(directory, "dep.js"), "export const v = 1;\n");
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      expect(runNode(directory, entry).stderr).toMatch(
        /^\(node:\d+\) \[MODULE_TYPELESS_PACKAGE_JSON\] Warning: /,
      );
      const result = runCli(directory, [entry]);
      expect(result.status).toBe(255);
      expect(result.stderr).toMatch(
        /tla-ts can't print the warning, with Node's process id, that Node prints where it reads \S+ as an ES module by its syntax, as \S+package\.json names no type\n$/,
      );
    },
  );

  it.each([
    ["dep.js", { "package.json": "{}\n", "dep.js": "export const v = 1;\n" }],
    [
      "lib/dep.js",
      { "lib/package.json": '{ "type": "commonjs" }\n', "lib/dep.js": "export const v = 1;\n" },
    ],
  ])("fails as Node does where it fails to link the program before it loads %s", (dep, files) => {
    const directory = copyFixtures("passing");
    mkdirSync(join(directory, "lib"), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
    writeFileSync(join(directory, "main.mjs"), `import "./missing.mjs";\nimport "./${dep}";\n`);
    const node = runNode(directory, "main.mjs");
    expect(node.stderr).toContain("Error [ERR_MODULE_NOT_FOUND]: Cannot find module");
    expect(node.stderr).not.toContain("Warning");
    expect(getExit(runCli(directory, ["main.mjs"]))).toEqual(getExit(node));
  });

  it.each([
    ["a flag", ["--import", "./loader.mjs"], {}],
    ["NODE_OPTIONS", [], { NODE_OPTIONS: '"--import" "./loader.mjs"' }],
  ])(
    "fails where Node does where a resolve hook that %s imports redirects to a missing file",
    (_way, flags, environment) => {
      const directory = copyFixtures("passing");
      const files = {
        "package.json": '{"type":"module"}\n',
        "tsconfig.json":
          '{ "compilerOptions": { "module": "nodenext", "allowImportingTsExtensions": true, "noEmit": true } }\n',
        "main.ts":
          'import { read } from "./use.ts";\nexport const check = () => read() === "node";\nif (!check()) throw new Error();\n',
        "use.ts": 'import { value } from "./value.ts";\nexport const read = () => value;\n',
        "value.ts": 'export const value: string = "checker";\n',
        "loader.mjs":
          'import { registerHooks } from "node:module";\nregisterHooks({\n  resolve: (specifier, context, next) =>\n    next(specifier === "./value.ts" ? "./node.ts" : specifier, context),\n});\n',
      };
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      const node = runNodeWith(directory, [...flags, "main.ts"], environment);
      expect(node.stderr).toMatch(
        /^node:internal\/modules\/esm\/resolve:\d+\n {4}throw new ERR_MODULE_NOT_FOUND\(\n/,
      );
      expect(getExit(runNodeWith(directory, [...flags, DIST_CLI, "main.ts"], environment))).toEqual(
        getExit(node),
      );
    },
  );

  it("fails where Node does where an entry that runs after an import flag names a file without its extension", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), '{"type":"module"}\n');
    writeFileSync(join(directory, "dep.js"), "export const v = 1;\n");
    writeFileSync(join(directory, "preload.mjs"), "");
    writeFileSync(join(directory, "main.mjs"), 'import "./dep";\n');
    const flags = ["--import", "./preload.mjs"];
    const node = runNodeWith(directory, [...flags, "main.mjs"]);
    expect(node.stderr).toMatch(
      /^node:internal\/modules\/run_main:\d+\n {4}triggerUncaughtException\(\n/,
    );
    expect(getExit(runNodeWith(directory, [...flags, DIST_CLI, "main.mjs"]))).toEqual(
      getExit(node),
    );
  });

  it("stops where a config file may give Node an import flag before an entry that fails to link", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), '{"type":"module"}\n');
    writeFileSync(join(directory, "dep.js"), "export const v = 1;\n");
    writeFileSync(join(directory, "preload.mjs"), "");
    writeFileSync(
      join(directory, "node.config.json"),
      '{"nodeOptions":{"import":["./preload.mjs"]}}\n',
    );
    writeFileSync(join(directory, "main.mjs"), 'import "./dep";\n');
    const flags = ["--experimental-config-file=node.config.json"];
    expect(runNodeWith(directory, [...flags, "main.mjs"]).stderr).toMatch(
      /^node:internal\/modules\/run_main:\d+\n {4}triggerUncaughtException\(\n/m,
    );
    const result = runNodeWith(directory, [...flags, DIST_CLI, "main.mjs"]);
    expect(result.stderr).not.toContain("node:internal/modules/esm/resolve:");
    expect(`${result.stdout}${result.stderr}`).toContain("tla-ts can't");
  });

  it("runs a file that a require loads as an ES module of a package.json without a type", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), "{}\n");
    writeFileSync(join(directory, "dep.js"), "export const v = 1;\n");
    writeFileSync(
      join(directory, "main.cjs"),
      'if (require("./dep.js").v !== 1) throw new Error("v");\n',
    );
    const node = runNode(directory, "main.cjs");
    expect(node.stderr).toBe("");
    expect(getExit(runCli(directory, ["main.cjs"]))).toEqual(getExit(node));
  });

  it("names an entry of TypeScript by its own name where its code has a syntax error", () => {
    const directory = copyFixtures("passing");
    const getCode = (statement: string) => `const total: number = 1;\n${statement} = total;\n`;
    writeFileSync(join(directory, "a.cts"), getCode("super.value"));
    expect(runNode(directory, "a.cts").stderr).toContain(
      `${join(realpathSync(directory), "a.cts")}:2\n`,
    );
    expect(getExit(runCli(directory, ["a.cts"]))).toEqual([
      255,
      "TlaTypeScriptError: a.cts:2:1 SyntaxError: 'super' keyword unexpected here\n",
    ]);
    writeFileSync(join(directory, "a.cts"), getCode("exports.value"));
    expect(runNode(directory, "a.cts").status).toBe(0);
    const result = runCli(directory, ["a.cts"]);
    expect(getExit(result)).toEqual([75, ""]);
    expect(result.stdout).toContain("tla-ts can't check any export of a.cts: ");
  });

  describe("rejects an entry's syntax error before it plans the checks of its exports", () => {
    const DIGIT = "0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9";
    const getCode = (comment: string, object: string) =>
      `/** ${comment} */\nexport const pick = (a: { x: ${DIGIT}; y: ${DIGIT} }, b: { x: ${DIGIT}; y: ${DIGIT} }) => [a, b];\nconst object = ${object};\n`;
    const DUPLICATE = '{ __proto__: null, "__proto__": null }';

    it.each([
      ["many arguments", "Picks two points."],
      ["a tag that tla-ts doesn't know", "@constrain"],
    ])("gives Node's error for an export with %s", (_value, comment) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "early.ts"), getCode(comment, DUPLICATE));
      expect(runNode(directory, "early.ts").stderr).toContain(
        `${join(realpathSync(directory), "early.ts")}:3\nconst object = ${DUPLICATE};\n`,
      );
      expect(getExit(runCli(directory, ["early.ts"]))).toEqual([
        255,
        "TlaTypeScriptError: early.ts:3:1 SyntaxError: Duplicate __proto__ fields are not allowed in object literals\n",
      ]);
    });

    it("reads the tags of an export where the entry parses", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "early.ts"), getCode("@constrain", "{ __proto__: null }"));
      expect(runNode(directory, "early.ts").status).toBe(0);
      expect(getExit(runCli(directory, ["early.ts"]))).toEqual([
        255,
        "TlaTypeScriptError: early.ts:1:5 Unknown tag: @constrain\n",
      ]);
    });
  });

  describe("runs an eval of a string that an import builds", () => {
    const check = (expected: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "a.ts"),
        `import { total } from "./dep.mts";\nif (total !== ${expected}) throw new Error("total " + total);\n`,
      );
      writeFileSync(
        join(directory, "dep.mts"),
        'const code: string = "1 + 1";\nexport const total = eval(code);\n',
      );
      return { node: runNode(directory, "a.ts"), cli: runCli(directory, ["a.ts"]) };
    };

    it("agrees with Node", () => {
      const result = check(2);
      expect(result.node.status).toBe(0);
      expect(result.cli.status).toBe(0);
      expect(result.cli.stdout).not.toContain("tla-ts can't");
    });

    it("rejects another result", () => {
      const result = check(3);
      expect(result.node.stderr).toContain("Error: total 2");
      expect(result.cli.stderr).toContain("Error: total 2");
      expect(result.cli.status).toBe(result.node.status);
    });
  });

  // Node's type stripping rejects syntax that it can't strip, which it runs in JavaScript.
  it.each([
    ["a with statement", "const o = { a: 1 };\nlet x = 2;\n  with (o) { a; }\nx++;\n"],
    ["a function that an if declares", "let x = 1;\nif (x) function f() {}\n"],
  ])("exits with Node's code and stderr where TypeScript holds %s", (_value, code) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "rejected.ts"), code);
    const result = runCli(directory, ["rejected.ts"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "rejected.ts")));
    expect(result.status).toBe(1);
    writeFileSync(join(directory, "accepted.js"), code);
    expect(getExit(runCli(directory, ["accepted.js"]))).toEqual([0, ""]);
  });

  it("checks a .jsx file as TypeScript emits it", () => {
    const directory = copyFixtures("passing");
    const getScript = (expected: string) =>
      `/** @jsxRuntime classic */\n/** @jsx h */\nconst h = (type, props, ...children) => type + "(" + children.join(",") + ")";\nconst view = <p>{1}<b>x</b></p>;\nif (view !== "${expected}") throw new Error(view);\n`;
    writeFileSync(join(directory, "view.jsx"), getScript("p(1,b(x))"));
    expect(getExit(runCli(directory, ["view.jsx"]))).toEqual([0, ""]);
    writeFileSync(join(directory, "wrong.jsx"), getScript("p(b(x))"));
    const wrong = runCli(directory, ["wrong.jsx"]);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("Error: p(1,b(x))");
  });

  it("requires a .tsx file as the ES module that TypeScript writes", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "view.tsx"),
      `/** @jsxRuntime classic */\n/** @jsx h */\nconst h = (type: string, props: unknown, ...children: string[]) => type + "(" + children.join(",") + ")";\nexport const view = <p>{"x"}</p>;\n`,
    );
    const getScript = (expected: string) =>
      `const loaded = require("./view.tsx");\nif (loaded.view !== "${expected}") throw new Error(loaded.view);\n`;
    writeFileSync(join(directory, "main.cjs"), getScript("p(x)"));
    expect(getExit(runNodeOnJsx(directory, "main.cjs"))).toEqual([0, ""]);
    expect(getExit(runCli(directory, ["main.cjs"]))).toEqual([0, ""]);
    writeFileSync(join(directory, "main.cjs"), getScript("p()"));
    // Node's ESM loader, which runs the hooks, puts its caret elsewhere than its CommonJS loader.
    const node = runNodeOnJsx(directory, "main.cjs");
    const wrong = runCli(directory, ["main.cjs"]);
    expect([wrong.status, node.status]).toEqual([1, 1]);
    expect([wrong.stderr, node.stderr]).toEqual([
      expect.stringContaining("\n\nError: p(x)\n"),
      expect.stringContaining("\n\nError: p(x)\n"),
    ]);
  });

  describe("runs a file of JSX as the code that TypeScript writes for it", () => {
    const REACT = join(import.meta.dirname, "../../../website/node_modules/react");
    const getScript = (extension: string, expected: string) =>
      `${extension === "tsx" ? "type Item = { n: number };\n" : ""}const Item = (props${extension === "tsx" ? ": Item" : ""}) =>\n  <li>\n    {props.n * 2}\n  </li>;\nconst list = <ul id="u">{[1, 2].map((n) => <Item key={n} n={n} />)}<>x</></ul>;\nconst seen = [typeof module, list.props.children.length, String(list.props.children[0][1].key), Item({ n: 3 }).props.children].join(" ");\nif (seen !== "${expected}") throw new Error(seen);\n`;

    it.each(["tsx", "jsx"])(
      "agrees with Node on a .%s file of React's automatic runtime",
      (extension) => {
        const directory = copyFixtures("passing");
        mkdirSync(join(directory, "node_modules"));
        symlinkSync(REACT, join(directory, "node_modules/react"));
        const file = `view.${extension}`;
        writeFileSync(join(directory, file), getScript(extension, "undefined 2 2 6"));
        expect(getExit(runNodeOnJsx(directory, file))).toEqual([0, ""]);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
        writeFileSync(join(directory, file), getScript(extension, "object 2 2 6"));
        const wrong = runCli(directory, [file]);
        expect(getExit(wrong)).toEqual(getExit(runNodeOnJsx(directory, file)));
        expect(wrong.status).toBe(1);
      },
      120_000,
    );

    it("runs a file of a classic pragma's JSX as the ES module that TypeScript writes", () => {
      const directory = copyFixtures("passing");
      const getPragmaScript = (expected: string) =>
        `/** @jsxRuntime classic */\n/** @jsx h */\nconst h = (type, props, ...children) => type + "(" + children.join(",") + ")";\nconst seen = [typeof module, String(this), <p>{1}</p>].join(" ");\nif (seen !== "${expected}") throw new Error(seen);\n`;
      writeFileSync(join(directory, "view.jsx"), getPragmaScript("undefined undefined p(1)"));
      expect(getExit(runNodeOnJsx(directory, "view.jsx"))).toEqual([0, ""]);
      expect(getExit(runCli(directory, ["view.jsx"]))).toEqual([0, ""]);
      writeFileSync(join(directory, "view.jsx"), getPragmaScript("object [object Object] p(1)"));
      const wrong = runCli(directory, ["view.jsx"]);
      expect(getExit(wrong)).toEqual(getExit(runNodeOnJsx(directory, "view.jsx")));
      expect(wrong.status).toBe(1);
    });

    it("names a file of JSX that TypeScript writes as CommonJS by its path", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: { jsx: "react", jsxFactory: "h", module: "commonjs", strict: true },
          include: ["*"],
        }),
      );
      writeFileSync(
        join(directory, "view.tsx"),
        'const h = (type: string, props: unknown, ...children: unknown[]) => `${type}(${children.join(",")})`;\nconst view: string = <p>{1}</p>;\nexport const shown = view;\nif (view !== "p(2)") throw new Error(view);\n',
      );
      const node = runNodeOnJsx(directory, "view.tsx");
      const result = runCli(directory, ["view.tsx"]);
      expect([result.status, node.status]).toEqual([1, 1]);
      expect(result.stderr).toMatch(/^\/[^\n]*\/view\.tsx:\d+\n/);
      expect(node.stderr.split("\n").slice(0, 2)).toEqual(result.stderr.split("\n").slice(0, 2));
    });

    // TypeScript's emit keeps JSX that a project's tsconfig.json preserves, which Node can't run.
    it.each([
      ["preserve", "react"],
      ["react-native", "react"],
    ])("stops at a project whose jsx is %s, and runs one whose jsx is %s", (kept, compiled) => {
      const directory = copyFixtures("passing");
      const getConfig = (jsx: string) =>
        JSON.stringify({ compilerOptions: { jsx, jsxFactory: "h", strict: true }, include: ["*"] });
      writeFileSync(
        join(directory, "view.tsx"),
        'const h = (type: string, props: unknown, ...children: unknown[]) => `${type}(${children.join(",")})`;\nconst view = <p>{1}</p>;\nif (view !== "p(1)") throw new Error(view);\n',
      );
      writeFileSync(join(directory, "tsconfig.json"), getConfig(kept));
      expect(runNodeOnJsx(directory, "view.tsx").stderr).toContain("SyntaxError");
      expect(getExit(runCli(directory, ["view.tsx"]))).toEqual([
        255,
        "TlaTypeScriptError: tla-ts can't run view.tsx, whose tsconfig.json leaves its JSX for another tool to compile\n",
      ]);
      writeFileSync(join(directory, "tsconfig.json"), getConfig(compiled));
      expect(getExit(runNodeOnJsx(directory, "view.tsx"))).toEqual([0, ""]);
      expect(getExit(runCli(directory, ["view.tsx"]))).toEqual([0, ""]);
    });
  });

  // https://github.com/aidenybai/tla-ts/issues/3719
  it.each([
    ["after the awaiting one", "after"],
    ["before the awaiting one", "before"],
    ["under a parent whose next import is sound", "parent"],
    ["under a parent whose first import is sound", "parents"],
    ["in a cycle", "left"],
  ])("loads the other modules where one fails %s", (_name, entry) => {
    const directory = copyFixtures("passing");
    const files = Object.entries({
      "log.mjs": "globalThis.log = [];",
      "late.mjs": 'import "./log.mjs"; log.push("late-starts"); await 0; log.push("late-ends");',
      "boom.mjs": 'import "./log.mjs"; log.push("boom"); throw new Error("boom");',
      "after.mjs": 'import "./late.mjs"; import "./boom.mjs"; log.push("after-runs");',
      "before.mjs": 'import "./boom.mjs"; import "./late.mjs"; log.push("before-runs");',
      "sound.mjs": 'import "./late.mjs"; log.push("sound-runs");',
      "parent.mjs": 'import "./after.mjs"; import "./sound.mjs"; log.push("parent-runs");',
      "parents.mjs": 'import "./sound.mjs"; import "./after.mjs"; log.push("parents-runs");',
      "left.mjs": 'import "./right.mjs"; import "./late.mjs"; log.push("left-runs");',
      "right.mjs":
        'import "./late.mjs"; import "./left.mjs"; import "./boom.mjs"; log.push("right-runs");',
      "main.mjs": `import "./log.mjs";
const watch = async (name, loading) => {
  try { await loading; log.push(name + "-loads"); } catch (error) { log.push(name + "-fails-with-" + error.message); }
};
await Promise.all([watch("entry", import("./${entry}.mjs")), watch("sound", import("./sound.mjs"))]);
await watch("entry", import("./${entry}.mjs"));
await watch("late", import("./late.mjs"));
throw new Error("BEGIN " + log.join() + " END");`,
    });
    for (const [name, text] of files) writeFileSync(join(directory, name), text);
    const getLog = (text: string) => /BEGIN (\S+) END/.exec(text)?.[1];
    const expected = getLog(runNode(directory, "main.mjs").stderr);
    expect(expected).toContain("entry-fails-with-boom,late-loads");
    expect(getLog(runCli(directory, ["main.mjs"]).stderr)).toBe(expected);
  });

  it("exits with Node's warning where a module's top-level await never settles", () => {
    const directory = copyFixtures("passing");
    const script =
      "let count = 0;\nif (count === 0) {\n  await new Promise(() => {});\n  count = 1;\n}\n";
    writeFileSync(join(directory, "stuck.ts"), script);
    const result = runCli(directory, ["stuck.ts"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "stuck.ts")));
    expect(result.status).toBe(13);
    writeFileSync(
      join(directory, "settled.ts"),
      script.replace("new Promise(() => {})", "Promise.resolve()"),
    );
    expect(getExit(runCli(directory, ["settled.ts"]))).toEqual([0, ""]);
  });

  it("checks a recursion 1,000 calls deep as Node runs it", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "deep.ts"),
      'const depth = (n: number): number => (n === 0 ? 0 : 1 + depth(n - 1));\nif (depth(1000) !== 1000) throw new Error("wrong depth");\n',
    );
    expect(getExit(runNode(directory, "deep.ts"))).toEqual([0, ""]);
    expect(getExit(runCli(directory, ["deep.ts"]))).toEqual([0, ""]);
  });

  it("checks a recursion 3,000 calls deep as Node runs it", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "deep.ts"),
      'const depth = (n: number): number => (n === 0 ? 0 : 1 + depth(n - 1));\nif (depth(3000) !== 3000) throw new Error("wrong depth");\n',
    );
    expect(getExit(runNode(directory, "deep.ts"))).toEqual([0, ""]);
    expect(getExit(runCli(directory, ["deep.ts"]))).toEqual([0, ""]);
  });

  describe("checks the functions that a module re-exports, by the names Node imports them by", () => {
    const getRun = (body: string, named: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "lib.ts"), `export const inc = (n: 0 | 1 | 2) => ${body};\n`);
      writeFileSync(
        join(directory, "other.ts"),
        'export const inc = (n: 0 | 1 | 2) => {\n  throw new Error("ambiguous");\n};\nexport const dec = (n: 0 | 1 | 2) => n - 1;\n',
      );
      writeFileSync(join(directory, "mid.ts"), 'export * from "./lib.ts";\n');
      writeFileSync(
        join(directory, "barrel.ts"),
        `export * from "./mid.ts";\nexport * from "./other.ts";\n${named}\n`,
      );
      writeFileSync(
        join(directory, "node.ts"),
        'import * as barrel from "./barrel.ts";\nconsole.log(JSON.stringify(Object.entries(barrel).flatMap(([name, value]) => (typeof value === "function" ? [[name, value]] : Object.entries(value).map(([member, inner]) => [`${name}.${member}`, inner]))).map(([name, f]) => [name, ...[0, 1, 2].map((n) => { try { return f(n); } catch (error) { return error.message; } })])));\n',
      );
      return {
        node: runNode(directory, "node.ts").stdout.trim(),
        cli: runCli(directory, ["-strictThrows", "barrel.ts"]),
      };
    };

    it("agrees with Node", () => {
      const result = getRun(
        "n + 1",
        'export { inc as plusOne } from "./lib.ts";\nexport * as tools from "./mid.ts";',
      );
      expect(result.node).toBe('[["dec",-1,0,1],["plusOne",1,2,3],["tools.inc",1,2,3]]');
      expect(result.cli.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.cli.status).toBe(0);
    });

    it.each([
      ["plusOne", 'export { inc as plusOne } from "./lib.ts";'],
      ["tools.inc", 'export * as tools from "./mid.ts";'],
    ])("stops where %s throws", (name, named) => {
      const result = getRun('{\n  if (n === 2) throw new Error("two");\n  return n + 1;\n}', named);
      expect(result.node).toBe(`[["dec",-1,0,1],["${name}",1,2,"two"]]`);
      expect(result.cli.stdout).toContain(`"${name} throws: two"`);
      expect(result.cli.status).toBe(10);
    });
  });

  describe("names a function the file exports under another name by that name, as Node imports it", () => {
    it.each([
      [
        "export",
        'const inc = (n: 0 | 1 | 2) => {\n  if (n === 2) throw new Error("two");\n  return n + 1;\n};\nexport { inc as plusOne };\n',
      ],
      [
        "module.exports",
        'const inc = (n: 0 | 1 | 2) => {\n  if (n === 2) throw new Error("two");\n  return n + 1;\n};\nmodule.exports = { plusOne: inc };\n',
      ],
    ])("in what a stateless %s throws", (_kind, source) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "renamed.ts"), source);
      writeFileSync(
        join(directory, "node.cjs"),
        'const renamed = require("./renamed.ts");\nconsole.log(JSON.stringify(Object.keys(renamed)));\n',
      );
      expect(runNode(directory, "node.cjs").stdout.trim()).toBe('["plusOne"]');
      const result = runCli(directory, ["-strictThrows", "renamed.ts"]);
      expect(result.stdout).toContain('"plusOne throws: two"');
      expect(result.status).toBe(10);
    });

    it("in the trace of an action and the invariant it violates", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "renamed.ts"),
        "let n = 0;\nconst step = (by: 1 | 2) => {\n  if (n < 3) n += by;\n};\nconst small = () => n < 3;\nexport { step as deposit, small as tiny };\n",
      );
      const result = runCli(directory, ["renamed.ts"]);
      expect(result.stdout).toContain("Error: Invariant tiny is violated.");
      expect(result.stdout).toMatch(/State 2: <deposit\([12]\) /);
      expect(result.stdout).not.toContain("<step(");
      expect(result.status).toBe(12);
    });
  });

  it("tells a program whose check overflows its stack, though Node runs it", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "deep.ts"),
      'const depth = (n: number): number => (n === 0 ? 0 : 1 + depth(n - 1));\nif (depth(8000) !== 8000) throw new Error("wrong depth");\n',
    );
    expect(getExit(runNode(directory, "deep.ts"))).toEqual([0, ""]);
    expect(getExit(runCli(directory, ["deep.ts"]))).toEqual([
      255,
      "TlaStackLimitError: tla-ts can't check this program within the stack: its check overflowed its 8 MB stack at depth 0\n",
    ]);
  });

  it("prints the line and message of an error in an imported file", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "word.mjs"), 'export const word = "éα😀";\n');
    writeFileSync(
      join(directory, "fail.mjs"),
      'import { word } from "./word.mjs";\nthrow new Error(word);\n',
    );
    writeFileSync(join(directory, "main.mjs"), 'import "./fail.mjs";\n');
    const node = runNode(directory, "main.mjs");
    expect(node.status).toBe(1);
    expect(node.stderr).toContain("fail.mjs:2");
    expect(getExit(runCli(directory, ["main.mjs"]))).toEqual(getExit(node));
  });

  describe("prints an engine error in an imported file as Node does", () => {
    const LIBRARY = "export const tags = { first: 1 };\n";

    it.each([
      ["an undeclared name", "dep.mjs", "export const mode = isDev ? 1 : 2;\n"],
      [
        "a property of undefined",
        "dep.mjs",
        'import { tags } from "./tags.mjs";\n\n// é\n\texport const size = "é" + tags.second.size;\n',
      ],
      ["a call of a number", "dep.cjs", "const one = 1;\nexports.value = one();\n"],
      [
        "a name in TypeScript",
        "dep.ts",
        "interface Tags {\n  size: number;\n}\nexport const size: Tags['size'] = missing;\n",
      ],
    ])("for %s", (_name, file, source) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(join(directory, "tags.mjs"), LIBRARY);
      writeFileSync(join(directory, file), source);
      writeFileSync(join(directory, "main.mjs"), `import "./${file}";\n`);
      const node = runNode(directory, "main.mjs");
      expect(node.status).toBe(1);
      expect(node.stderr).toContain(`${file}:`);
      expect(getExit(runCli(directory, ["main.mjs"]))).toEqual(getExit(node));
    });

    it("where a function of the file throws", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dep.mjs"), "export const read = (tags) =>\n  tags.first;\n");
      writeFileSync(
        join(directory, "main.mjs"),
        'import { read } from "./dep.mjs";\nread({ first: 1 });\nread(undefined);\n',
      );
      const node = runNode(directory, "main.mjs");
      expect(node.stderr).toContain("dep.mjs:2");
      expect(getExit(runCli(directory, ["main.mjs"]))).toEqual(getExit(node));
    });

    it("where a module has nothing to check", () => {
      const directory = writeBundlerProject({
        "env.d.ts": "declare const __DEV__: boolean;\n",
        "lib.ts": 'export const mode = __DEV__ ? "dev" : "prod";\n',
        "main.ts": 'import { mode } from "./lib.ts";\nexport class Box {\n    mode = mode;\n}\n',
      });
      const node = runNode(directory, "main.ts");
      expect(node.stderr).toContain("lib.ts:1");
      expect(node.stderr).toContain("__DEV__ is not defined");
      const cli = runCli(directory, ["main.ts"]);
      const note =
        "env.d.ts:1 only declares __DEV__. If your build sets it, set it on globalThis in a file that is imported first.\n";
      expect(cli.stderr.endsWith(note)).toBe(true);
      expect(getExit({ ...cli, stderr: cli.stderr.slice(0, -note.length) })).toEqual(getExit(node));
    });
  });

  it.each([
    ["a require", "main.mjs", { "main.mjs": "require;\nexport {};\n" }],
    ["a module in a function", "main.mjs", { "main.mjs": "const read = () => module;\nread();\n" }],
    [
      "a ReferenceError an imported module throws",
      "main.mjs",
      {
        "main.mjs": 'import "./dep.mjs";\n',
        "dep.mjs": 'throw new ReferenceError("__dirname is not defined");\n',
      },
    ],
    [
      "an exports in a .js file of a module package",
      "main.js",
      { "package.json": '{ "type": "module" }\n', "main.js": "exports;\n" },
    ],
    [
      "a ReferenceError the program throws",
      "main.mjs",
      { "main.mjs": 'throw new ReferenceError("require is not defined");\n' },
    ],
  ])("prints Node's message for %s that an ES module leaves uncaught", (_name, entry, files) => {
    const directory = copyFixtures("passing");
    for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
    const node = runNode(directory, entry);
    expect(node.stderr).toContain(" is not defined in ES module scope");
    expect(getExit(runCli(directory, [entry]))).toEqual(getExit(node));
  });

  it.each([
    [
      "an import()",
      "main.mjs",
      `const messages = [];
try { await import("./plain.mjs"); } catch (error) { messages.push(error.message, error.code); }
try { await import("./plain.mjs"); } catch (error) { messages.push(error.message); }
try { await import("./awaits.mjs"); } catch (error) { messages.push(error.message, error.code); }
try { exports; } catch (error) { messages.push(String(error)); }
throw new Error(JSON.stringify(messages));
`,
    ],
    [
      "a require of an ES module",
      "main.cjs",
      `try { require("./plain.mjs"); } catch (error) { throw new Error(JSON.stringify(error.message)); }\n`,
    ],
    [
      "a typeless TypeScript module",
      "main.ts",
      `let message = "";
try { require("missing-package"); } catch (error) { message = String(error); }
throw new Error(message);
export {};
`,
    ],
  ])("gives Node's message for a CommonJS global that %s catches", (_name, entry, source) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), "{}\n");
    writeFileSync(join(directory, "plain.mjs"), "require;\nexport {};\n");
    writeFileSync(join(directory, "awaits.mjs"), "await 0;\nrequire;\nexport {};\n");
    writeFileSync(join(directory, entry), source);
    const node = runNode(directory, entry);
    expect(node.stderr).toContain("is not defined");
    expect(getWarnedExit(runCli(directory, [entry]))).toEqual(getWarnedExit(node));
  });

  it("reads the right source for functions in separate modules", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "word.mjs"), 'export const word = () => "éα😀";\n');
    writeFileSync(join(directory, "size.mjs"), "export const size = (s) => s.length;\n");
    writeFileSync(
      join(directory, "main.mjs"),
      `import { word } from "./word.mjs";
import { size } from "./size.mjs";
const local = () => 1;
if (String(word) !== '() => "éα😀"' || String(size) !== "(s) => s.length" ||
    String(local) !== "() => 1") throw new Error("wrong source");
`,
    );
    const node = runNode(directory, "main.mjs");
    expect(node.status).toBe(0);
    expect(getExit(runCli(directory, ["main.mjs"]))).toEqual(getExit(node));
  });

  const getCharacters = (start: number, length: number) =>
    Array.from({ length }, (_value, index) => String.fromCodePoint(start + index)).join("");

  describe.each([
    ["across the first supplementary code point", getCharacters(0xff00, 32768), "𐀀"],
    ["starting at U+10041, whose low 16 bits spell A", getCharacters(0x10041, 4096), "𐁁"],
    ["with alternating scripts and widths", "éAα😀文𐐀".repeat(1024), "😀"],
  ])("reads function source %s", (_description, text, missing) => {
    const source = `() => "${text}"`;
    const file = "alphabet.cjs";
    const checkSource = (expected: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, file),
        `const read = ${source};
const next = () => 1;
if (String(read) !== ${JSON.stringify(expected)} || String(next) !== "() => 1") {
  throw new Error(read().slice(254, 262));
}
`,
      );
      const node = runNode(directory, file);
      expect(getExit(runCli(directory, [file]))).toEqual(getExit(node));
      return node.status;
    };

    it("keeps every code unit in this function and the next", () => {
      expect(checkSource(source)).toBe(0);
    });

    it("prints the same error as Node for a missing character", () => {
      expect(checkSource(source.replace(missing, ""))).toBe(1);
    });
  });

  describe.each([
    ["script", "cjs"],
    ["module", "mjs"],
  ])(
    "prints an uncaught error on a line of é, €, and 😀 in a %s as Node does",
    (_value, extension) => {
      const getScripts = (length: number) => ({
        [`plain.${extension}`]: `const word = "é€😀";\nif (word.length !== ${length}) throw new Error("é€😀 " + word.length);\n`,
        [`tabs.${extension}`]: `const word = "😀\\té";\tif (word.length !== ${length}) throw new Error(word + " €");\n`,
      });

      it.each(Object.keys(getScripts(4)))("agrees with Node on %s", (file) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, file), getScripts(4)[file]);
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it.each(Object.keys(getScripts(5)))("rejects another result on %s", (file) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, file), getScripts(5)[file]);
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    },
  );

  describe.each([
    ["script", "cjs"],
    ["module", "mjs"],
  ])(
    "prints an uncaught error on a line longer than Node's underline in a %s as Node does",
    (_value, extension) => {
      it.each([1013, 1019, 1020])("on a throw %i characters into the line", (start) => {
        const directory = copyFixtures("passing");
        const file = `long.${extension}`;
        writeFileSync(
          join(directory, file),
          `const padding = "${"x".repeat(start - 20)}"; throw new Error("long");\n`,
        );
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    },
  );

  it("prints a long Unicode message without splitting a surrogate pair", () => {
    const directory = copyFixtures("passing");
    const file = "message.mjs";
    writeFileSync(join(directory, file), 'throw new Error("😀Aα".repeat(4096));\n');
    const node = runNode(directory, file);
    expect(node.status).toBe(1);
    expect(getExit(runCli(directory, [file]))).toEqual(getExit(node));
  });

  it.each([
    ["a lone surrogate", 'throw new Error("\\ud800");\n'],
    ["a split pair", 'throw new Error("éAα😀文𐐀".repeat(1024).slice(254, 260));\n'],
    ["a control character", 'throw new Error("a\\u0001b");\n'],
    ["a character that the code lacks", "throw new Error(String.fromCharCode(233));\n"],
  ])("stops where an uncaught error's message holds %s", (_value, source) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "text.cjs"), source);
    expect(runNode(directory, "text.cjs").status).toBe(1);
    const result = runCli(directory, ["text.cjs"]);
    expect(result.status).not.toBe(1);
    expect(result.stdout).toContain(
      "tla-ts can't print what Node prints for this uncaught exception",
    );
  });

  it.each([
    ["a cause", "error.ts", 'throw new RangeError("total", { cause: 1 });\n'],
    [
      "keys after a cause",
      "keys.mjs",
      'throw Object.assign(new Error("keys", { cause: "why" }), { code: "E_KEYS", zero: -0, big: 2n, "a-b": null, flag: true, gone: undefined });\n',
    ],
    [
      "a code on an error without frames",
      "short.cjs",
      'Error.stackTraceLimit = 0;\nthrow Object.assign(new Error("short"), { code: "E_SHORT" });\n',
    ],
    [
      "a code on an error without frames as long as Node puts on one line",
      "edge.cjs",
      `Error.stackTraceLimit = 0;\nthrow Object.assign(new Error("${"x".repeat(44)}"), { code: "E_LONG" });\n`,
    ],
    [
      "a code on an error without frames a character too long for one line",
      "long.cjs",
      `Error.stackTraceLimit = 0;\nthrow Object.assign(new Error("${"x".repeat(45)}"), { code: "E_LONG" });\n`,
    ],
  ])("prints %s that an uncaught error holds as Node does", (_name, file, source) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, file), source);
    const node = runNode(directory, file);
    expect(node.stderr).toMatch(/ \{\n {2}|\{ code/);
    expect(getExit(runCli(directory, [file]))).toEqual(getExit(node));
  });

  it.each([
    ["a string property", "error.id = Math.random().toString(36);"],
    ["a number property", "error.id = Math.random();"],
    ["a stack", 'error.stack = "Error: " + Math.random().toString(36);'],
    ["a name beside a stack", 'error.stack = "Error: a"; error.name = Math.random().toString(36);'],
  ])("stops where an uncaught error holds %s made from Math.random", (_name, setup) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "drawn.ts"),
      `const error: any = new Error("a");\n${setup}\nthrow error;\n`,
    );
    expect(runNode(directory, "drawn.ts").status).toBe(1);
    const result = runCli(directory, ["drawn.ts"]);
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      "tla-ts can't print what Node prints for this uncaught exception",
    );
  });

  it("prints the ReferenceError of a CommonJS global in an ES module with top-level await as Node does", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "main.mjs"), "await 0;\nrequire;\nexport {};\n");
    const node = runNode(directory, "main.mjs");
    expect(node.stderr).toContain("ReferenceError: require is not defined\n");
    expect(getExit(runCli(directory, ["main.mjs"]))).toEqual(getExit(node));
  });

  // https://github.com/aidenybai/tla-ts/issues/3687
  it.each([
    ["throws an error after it read its stack", "made.stack;\nthrow made;", "module"],
    ["throws an error whose stack it set", 'made.stack = "mine";\nthrow made;', "module"],
    [
      "throws an error after a read through a child",
      "Object.create(made).stack;\nthrow made;",
      "module",
    ],
    ["throws such an error after an await", "await 0;\nmade.stack;\nthrow made;", "async"],
    [
      "throws such an error in a file with an await",
      "made.stack;\nif (made.cause) await 0;\nthrow made;",
      "async",
    ],
    ["rejects a promise with such an error", "made.stack;\nPromise.reject(made);", "rejection"],
    [
      "throws an error without frames",
      'Error.stackTraceLimit = 0;\nthrow new Error("none");',
      "module",
    ],
    [
      "rejects a promise with an error without frames",
      'Error.stackTraceLimit = 0;\nPromise.reject(new Error("none"));',
      "rejection",
    ],
    ["throws an error that it logged", 'console.log("failed", made);\nthrow made;', "module"],
    [
      "throws an error that it logged three times",
      "console.log([made]);\nconsole.info(made);\nconsole.log([made]);\nthrow made;",
      "module",
    ],
    [
      "rejects a promise with an error that it logged",
      "console.dir(made);\nPromise.reject(made);",
      "rejection",
    ],
    [
      "captures the stack of an error that it logged",
      "console.log(made);\nError.captureStackTrace(made);\nthrow made;",
      "main.mjs",
    ],
    [
      "throws an error of which it logged the message",
      "console.log(made.message, { made: String(made) });\nthrow made;",
      "main.mjs",
    ],
    [
      "throws an error that no console method formats",
      'console.assert(true, made);\nconsole.log(Object.defineProperty({}, "made", { value: made }));\nthrow made;',
      "main.mjs",
    ],
    [
      "throws a ReferenceError after it read its stack",
      "try { missing; } catch (error) { error.stack; throw error; }",
      "module",
    ],
    [
      "throws the error of a call after it read its stack",
      "try { made(); } catch (error) { error.stack; throw error; }",
      "module",
    ],
    ["throws a number", "throw 5;", "module"],
    ["throws a number after an await", "await 0;\nthrow 5;", "async"],
    ["rejects a promise with a number", "Promise.reject(5);", "primitive"],
    [
      "throws an error after a second capture",
      "made.stack;\nError.captureStackTrace(made);\nthrow made;",
      "main.mjs",
    ],
    [
      "throws a read from null after it read its stack",
      "try { null.key; } catch (error) { error.stack; throw error; }",
      "main.mjs",
    ],
    ["throws an error whose message it read", "made.message;\nthrow made;", "main.mjs"],
  ])("says where Node does that a module %s", (_name, source, place) => {
    const places = new Map([
      ["module", /^\n?node:internal\/modules\/esm\/module_job:\d+\n/],
      ["async", /^\n?node:internal\/modules\/run_main:\d+\n/],
      ["rejection", /^node:internal\/process\/promises:\d+\n {4}triggerUncaughtException\(err/],
      ["primitive", /^node:internal\/process\/promises:\d+\n {6}new UnhandledPromiseRejection/],
      ["main.mjs", /^file:.*main\.mjs:\d+\n/],
    ]);
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "main.mjs"), `const made = new Error("made");\n${source}\n`);
    const node = runNode(directory, "main.mjs");
    expect(node.stderr).toMatch(places.get(place) ?? "");
    expect(getExit(runCli(directory, ["main.mjs"]))).toEqual(getExit(node));
  });

  describe("writes the frames that Node runs an entry from", () => {
    const THROWS =
      'throw new Error(String(new Error("shown").stack).replaceAll("\\n    at ", "|"));\n';
    const TYPELESS = { "lib/package.json": "{}", "lib/dep.js": "export const dep = 1;\n" };

    const writeFiles = (files: Record<string, string>) => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "lib"));
      for (const [name, text] of Object.entries(files)) {
        writeFileSync(join(directory, name), text);
      }
      return directory;
    };

    const getStack = (stderr: string) => /^Error: Error: shown\|.*$/m.exec(stderr)?.[0];

    it.each<[string, string, Record<string, string>]>([
      ["an ES module", "main.mjs", { "main.mjs": THROWS }],
      ["an ES module that awaits later", "main.mjs", { "main.mjs": `${THROWS}await 0;\n` }],
      [
        "an ES module that imports the one that throws",
        "main.mjs",
        {
          "main.mjs": 'import "./throws.mjs";\nimport "./awaits.mjs";\n',
          "throws.mjs": THROWS,
          "awaits.mjs": "await 0;\n",
        },
      ],
      [
        "an ES module that awaits and imports one of a typeless package",
        "main.mjs",
        { ...TYPELESS, "main.mjs": `import "./lib/dep.js";\n${THROWS}await 0;\n` },
      ],
      ["a file without a package", "main.js", { "main.js": `export {};\n${THROWS}` }],
      [
        "a file without a package that awaits later",
        "main.js",
        { "main.js": `export {};\n${THROWS}await 0;\n` },
      ],
      [
        "a file without a package that imports one of a typeless package",
        "main.js",
        { ...TYPELESS, "main.js": `import "./lib/dep.js";\n${THROWS}` },
      ],
      [
        "a file of a typeless package",
        "lib/main.ts",
        { ...TYPELESS, "lib/main.ts": `export {};\n${THROWS}` },
      ],
    ])("%s", (_name, entry, files) => {
      const directory = writeFiles(files);
      const expected = getStack(runNode(directory, entry).stderr);
      expect(expected).toMatch(/\|.*node:internal\/modules\/esm\/module_job:\d+:\d+/);
      expect(getStack(runCli(directory, [entry]).stderr)).toBe(expected);
    });

    it("stops where a flag of Node loads the entry another way", () => {
      const result = spawnSync(process.execPath, [DIST_CLI, "main.mjs"], {
        cwd: writeFiles({ "main.mjs": THROWS }),
        encoding: "utf8",
        env: { ...process.env, NODE_OPTIONS: "--import=data:text/javascript,0" },
      });
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't tell the frames that Node runs this program from",
      );
    });
  });

  it.each([
    "console.log({ made });",
    "console.log(new Map([[made, 1]]), new Set([1]));",
    "console.log(new Set([1, made]));",
    'console.log(new Error("outer", { cause: made }));',
    "console.assert(false, made);",
  ])("stops where it can't tell whether Node formats the thrown error at %s", (source) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "main.mjs"),
      `const made = new Error("made");\n${source}\nthrow made;\n`,
    );
    expect(runNode(directory, "main.mjs").status).toBe(1);
    const result = runCli(directory, ["main.mjs"]);
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      "tla-ts can't print what Node prints for this uncaught exception",
    );
  });

  it.each([
    ["the module threw", "throw 5;\n"],
    ["the entry threw", ""],
  ])("stops where it can't tell whether %s a number after import()", (_name, source) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "part.mjs"), source);
    writeFileSync(join(directory, "main.mjs"), 'await import("./part.mjs");\nthrow 5;\n');
    expect(runNode(directory, "main.mjs").status).toBe(1);
    const result = runCli(directory, ["main.mjs"]);
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      "tla-ts can't print what Node prints for this uncaught exception",
    );
  });

  it("stops where a script leaves an error uncaught whose properties Node prints", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "error.ts"),
      'throw new RangeError("total", { cause: { at: 1 } });\n',
    );
    const result = runCli(directory, ["error.ts"]);
    expect(result.status).not.toBe(1);
    expect(result.stdout).toContain(
      "tla-ts can't print what Node prints for this uncaught exception",
    );
  });
});

describe("takes each way of a load whose modules compare the clock 18 times in all", () => {
  const LOADS = 18;
  const writeLoads = (check: string) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "note.ts"),
      "let calls = 0;\nlet last = 0;\nexport const note = () => {\n  const now = Date.now();\n  calls = now - last < 16 ? calls + 1 : 0;\n  last = now;\n};\nexport const getCalls = () => calls;\n",
    );
    const files = Array.from({ length: LOADS }, (_value, index) => `load-${index}.ts`);
    for (const file of files) {
      writeFileSync(join(directory, file), 'import { note } from "./note.ts";\nnote();\n');
    }
    writeFileSync(
      join(directory, "main.ts"),
      `${files.map((file) => `import "./${file}";\n`).join("")}import { getCalls } from "./note.ts";\nlet seen = 0;\nexport const read = () => {\n  seen = getCalls();\n};\nexport const isExpected = () => ${check};\n`,
    );
    return directory;
  };

  it("finds no other count of quick calls", () => {
    const result = runCli(writeLoads(`seen <= ${LOADS}`), ["main.ts"]);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.stdout).toContain(" 54 distinct states found, 0 states left on queue.");
  });

  it.each([1, 9, LOADS])("reaches %i quick calls, as Node does on such a clock", (count) => {
    const directory = writeLoads(`seen !== ${count}`);
    const result = runCli(directory, ["main.ts"]);
    expect(result.stdout).toContain("Error: Invariant isExpected is violated.");
    const clock = `let reads = 0; let now = 0; Date.now = () => (now += reads++ < ${LOADS - count} ? 100 : 1);`;
    const node = runNodeWith(directory, [
      "--import",
      `data:text/javascript,${encodeURIComponent(clock)}`,
      "--input-type=module",
      "--eval",
      'import { isExpected, read } from "./main.ts"; read(); console.log(isExpected());',
    ]);
    expect(node.stdout).toBe("false\n");
  });
});

describe("number a state's objects in the program's file order", () => {
  it.each(["shop", "store"])(
    "dumps x's exports before y's whichever module ids the package %s gives them",
    (name) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), JSON.stringify({ name }));
      writeFileSync(join(directory, "x.cjs"), "module.exports = { mark: 71717 };\n");
      writeFileSync(join(directory, "y.cjs"), "module.exports = { mark: 82828 };\n");
      writeFileSync(
        join(directory, "main.cts"),
        'const x = require("./x.cjs");\nconst y = require("./y.cjs");\nlet calls = 0;\nmodule.exports.check = (n: 0 | 1) => {\n  calls = Math.min(calls + 1, 2);\n  const items: number[][] = [[x.mark + y.mark]];\n  return calls === 2 && n === 1 ? items[1][0] : calls;\n};\n',
      );
      expect(runCli(directory, ["-noGenerateSpecTE", "-dump", "states", "main.cts"]).status).toBe(
        14,
      );
      const first = readFileSync(join(directory, "states.dump"), "utf8").split("State 2:")[0];
      const xMark = first.indexOf("i |-> 71717");
      expect([xMark >= 0, xMark < first.indexOf("i |-> 82828")]).toEqual([true, true]);
    },
  );
});
