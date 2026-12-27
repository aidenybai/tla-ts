import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { parseConfig } from "../../src/config";
import { createEnvironment } from "../../src/environment";
import { TlaTypeScriptError } from "../../src/errors";
import { check } from "../../src/parallel";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import {
  checkModuleKeys,
  getModuleBlocks,
  getModuleKeys,
} from "../../src/typescript/spec/module-order";
import { getBuildId } from "../../scripts/build-id";
import {
  clearMemoryModuleUnits,
  decodeCompiledFileUnit,
  decodeParsedFileMeta,
  encodeCompiledFileUnit,
  encodeParsedFileMeta,
  loadCachedDomTablesJson,
  saveCachedDomTablesJson,
} from "../../src/typescript/spec/module-unit";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem } from "../../src/typescript/system";

const PACKAGE = join(import.meta.dirname, "../..");

const system = createMemorySystem(new Map([["package.json", JSON.stringify({ name: "shop" })]]), {
  fileName: "main.ts",
  source: "",
});

const getOrder = (imports: Record<string, string[]>) => {
  const paths = Object.keys(imports);
  const files = paths.map((path) => ({
    path: `/${path}.ts`,
    targets: new Map(imports[path].map((target) => [target, paths.indexOf(target) + 1])),
  }));
  return getModuleBlocks(files, getModuleKeys(files, system)).map((block) =>
    block.map((file) => paths[file]),
  );
};

describe("order a program's modules the same way in every program", () => {
  it("puts a module's imports before it whichever entry loads it", () => {
    const cart = getOrder({
      cart: ["price", "tax", "format"],
      price: ["format"],
      tax: ["price"],
      format: [],
    });
    const receipt = getOrder({ receipt: ["tax", "format"], tax: ["price"], format: [], price: [] });
    const shared = ["price", "tax", "format"];
    expect(cart.flat().filter((name) => shared.includes(name))).toEqual(
      receipt.flat().filter((name) => shared.includes(name)),
    );
    expect(cart.flat().indexOf("format")).toBeLessThan(cart.flat().indexOf("price"));
    expect(cart.flat().indexOf("price")).toBeLessThan(cart.flat().indexOf("tax"));
    expect(cart.flat().at(-1)).toBe("cart");
  });

  it("gives modules that import each other one block", () => {
    expect(getOrder({ main: ["even"], even: ["odd"], odd: ["even"] })).toEqual([
      expect.arrayContaining(["even", "odd"]),
      ["main"],
    ]);
  });

  it("tells apart two installed copies of one package", () => {
    const copies = ["react@19.2.5", "react@19.2.5_types"].map((folder) => ({
      path: `/app/node_modules/.pnpm/${folder}/node_modules/react/index.js`,
      targets: new Map<string, number>(),
    }));
    expect(getModuleBlocks(copies, getModuleKeys(copies, system)).flat().toSorted()).toEqual([
      0, 1,
    ]);
  });

  it("stops where two modules hash to one key", () => {
    expect(() =>
      checkModuleKeys(
        new Map([
          ["/src/cart.ts", "0a1b2c3d"],
          ["/src/tax.ts", "0a1b2c3d"],
        ]),
      ),
    ).toThrow(
      "tla-ts can't tell the modules /src/cart.ts and /src/tax.ts apart, as both hash to the module key 0a1b2c3d",
    );
  });

  it("stops where two module keys give one module id", () => {
    expect(() =>
      checkModuleKeys(
        new Map([
          ["/src/cart.ts", "0000001a"],
          ["/src/tax.ts", "00hr8lym"],
        ]),
      ),
    ).toThrow(
      "tla-ts can't tell the modules /src/cart.ts and /src/tax.ts apart, as both get the module id 65582",
    );
  });
});

let runtime: ReturnType<typeof prepareRuntime>;

beforeAll(() => {
  runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));
});

describe("name a module's definitions the same way in every program", () => {
  it("looks up the entry path when the file id ends in a printable UTF-16 unit", async () => {
    const fileName = "math1362.ts";
    const source = "export const value = 321;\n";
    const compiled = compileToJsTla(source, fileName, runtime, {
      isModule: true,
      system: createMemorySystem(new Map(), { fileName, source }),
    });
    const result = await check({
      ...compiled,
      source: compiled.source.replace(
        "====",
        'ASSUME ProgramHostFilePath(HostEntryFile) = StringUnits("/math1362.ts")\n====',
      ),
      workers: 1,
    });
    expect(result.status).toBe("success");
  });

  const files = new Map([
    [
      "tax.ts",
      'import { round } from "./format.ts";\nexport const tax = (price: number) => round(price * 0.2);\n',
    ],
    ["format.ts", "export const round = (value: number) => `€${Math.round(value)}`;\n"],
    ["extra.ts", "export const extra = (value: number) => [value, `${value}`];\n"],
  ]);

  const getModuleNames = (source: string) => {
    const programSystem = createMemorySystem(files, { fileName: "main.ts", source });
    const code =
      compileToJsTla(source, "main.ts", runtime, {
        isModule: true,
        system: programSystem,
      }).loadModule("ProgramCode") ?? "";
    const sources = code.matchAll(/^SourceText(\w+) == ((?:StringUnits|HexUnits)\(".+"\))$/gm);
    return new Map(
      [...sources].map((match) => [
        match[2],
        [...code.matchAll(new RegExp(`^\\w+?${match[1]}(?:_\\d+)? ==`, "gm"))].map(
          (definition) => definition[0],
        ),
      ]),
    );
  };

  it("keeps a module's names when the program adds a file", () => {
    const names = getModuleNames('import { tax } from "./tax.ts";\nconsole.log(tax(10));\n');
    const grown = getModuleNames(
      'import { extra } from "./extra.ts";\nimport { tax } from "./tax.ts";\nconsole.log(tax(10), extra(1));\n',
    );
    expect(names.size).toBe(2);
    expect(new Map([...grown].filter((entry) => names.has(entry[0])))).toEqual(names);
  });
});

describe("stop a program whose modules get one module id", () => {
  it("names both modules and the id they share", () => {
    const source =
      'import { a } from "./m95688.js";\nimport { b } from "./m103273.js";\nconsole.log(a + b);\n';
    const programSystem = createMemorySystem(
      new Map([
        ["m95688.js", "export const a = 1;\n"],
        ["m103273.js", "export const b = 2;\n"],
      ]),
      { fileName: "main.js", source },
    );
    const compile = () =>
      compileToJsTla(source, "main.js", runtime, { isModule: true, system: programSystem });
    expect(compile).toThrow(TlaTypeScriptError);
    expect(compile).toThrow(
      "tla-ts can't tell the modules /m95688.js and /m103273.js apart, as both get the module id 61454602",
    );
  });
});

describe("reuse immutable per-module compilation units soundly", () => {
  const withIsolatedUnitDir = (run: (dir: string) => void | Promise<void>) => {
    const dir = mkdtempSync(join(tmpdir(), "tla-ts-unit-test-"));
    const prevDir = process.env.TLA_TS_UNIT_DIR;
    const prevEnabled = process.env.TLA_TS_MODULE_UNITS;
    process.env.TLA_TS_UNIT_DIR = dir;
    process.env.TLA_TS_MODULE_UNITS = "1";
    clearMemoryModuleUnits();
    const cleanup = () => {
      clearMemoryModuleUnits();
      if (prevDir === undefined) delete process.env.TLA_TS_UNIT_DIR;
      else process.env.TLA_TS_UNIT_DIR = prevDir;
      if (prevEnabled === undefined) delete process.env.TLA_TS_MODULE_UNITS;
      else process.env.TLA_TS_MODULE_UNITS = prevEnabled;
      rmSync(dir, { recursive: true, force: true });
    };
    try {
      const result = run(dir);
      if (result instanceof Promise) return result.finally(cleanup);
      cleanup();
      return undefined;
    } catch (error) {
      cleanup();
      throw error;
    }
  };

  it("round-trips binary CompiledFileUnit and ParsedFileMeta including lone surrogates", () => {
    const loneSurrogate = "a\uD800b\uDC00c";
    const unit = {
      rows: {
        kinds: new Uint8Array([1, 2, 3]),
        placements: new Uint16Array([0, 4, 8]),
        names: new Int32Array([0, 1, 2]),
        firsts: new Int32Array([0, 1, 1]),
        counts: new Int32Array([1, 0, 2]),
        operands: new Int32Array([1, 0, 2]),
        texts: ["s", loneSurrogate, "Statements_1"],
      },
      uniqueTextFlags: new Uint8Array([0, 0, 1]),
      definitions: new Int32Array([2]),
      sourceTextDef: 0,
      codeDefs: new Int32Array([-1, 2]),
      loopBodies: new Int32Array([1]),
      bodyNodes: new Int32Array([0]),
      instantiationNodes: new Int32Array([1]),
      runtimeNamedClasses: new Int32Array([]),
      emptyFunctionCodeLocalNumbers: new Int32Array([1]),
      templatesCount: 2,
      usesSiteBase: true,
      moduleDeclarationsName: "ModuleDeclarations_1",
      isAsync: true,
      usesDynamicImport: false,
      words: ["foo", loneSurrogate],
      identifiers: ["bar"],
      scanNames: ["foo", "bar"],
      scanOcc: new Int32Array([3, 1]),
      scanFlags: new Uint8Array([1, 2]),
      usedDeclaredNames: ["extDecl"],
      usedUndeclaredNames: ["extUndec"],
      checkedEscapingTrue: ["escT"],
      checkedEscapingFalse: ["escF"],
      checkedOccSingle: ["onceFn"],
      checkedOccMulti: ["multiFn"],
      envReads: [
        ["NODE_ENV", "production"],
        ["MISSING_VAR", undefined],
      ] as const,
    };
    const decoded = decodeCompiledFileUnit(encodeCompiledFileUnit(unit));
    expect(decoded).toBeDefined();
    expect(decoded!.rows.texts).toEqual(unit.rows.texts);
    expect([...decoded!.rows.kinds]).toEqual([...unit.rows.kinds]);
    expect([...decoded!.rows.operands]).toEqual([...unit.rows.operands]);
    expect([...decoded!.uniqueTextFlags]).toEqual([...unit.uniqueTextFlags]);
    expect(decoded!.envReads).toEqual(unit.envReads);
    expect(decoded!.usesSiteBase).toBe(true);
    expect(decoded!.isAsync).toBe(true);
    expect(decoded!.moduleDeclarationsName).toBe("ModuleDeclarations_1");

    const meta = {
      resolvedKind: "commonjs" as const,
      hasModuleSyntax: false,
      isPruned: true,
      transpiledTextLength: 1234,
      specifiers: [
        { text: "./dep.js", isRequire: true },
        { text: "./esm.mjs", isRequire: false },
      ],
      isProcessDeclared: false,
      hasEvalOrFunction: false,
      hasTimeZoneWord: true,
      hasProcessWord: true,
      hasTimerValue: false,
      builtinModuleIds: ["node:events"],
      isNamingEventTarget: true,
      isNamingDomException: true,
      hasCjsAnalysis: true,
      cjsExports: ["default", "helper"],
      cjsReexports: [],
      envReads: [["NODE_ENV", "production"] as const, ["DEBUG", undefined] as const],
    };
    expect(decodeParsedFileMeta(encodeParsedFileMeta(meta))).toEqual(meta);
  });

  it("produces identical ProgramCode on cold, disk-warm, and memory-warm compiles", async () => {
    await withIsolatedUnitDir(async () => {
      const moduleFiles = new Map([
        ["package.json", JSON.stringify({ name: "unit-reuse", type: "module" })],
        [
          "lib.mjs",
          "export function compute(x) { function inner(n) { return n * 2; } return inner(x) + 1; }\nexport const label = `v${1 + 2}`;\n",
        ],
        [
          "cjs-dep.cjs",
          "const helper = () => 40;\nfunction empty() {}\nmodule.exports = { answer: helper() + 2, empty };\n",
        ],
      ]);
      const entry =
        'import { compute, label } from "./lib.mjs";\nimport cjs from "./cjs-dep.cjs";\nexport const out = `${label}:${compute(cjs.answer)}`;\n';
      const makeSystem = () =>
        createMemorySystem(moduleFiles, { fileName: "main.mjs", source: entry });

      delete process.env.TLA_TS_MODULE_UNITS;
      const cold = compileToJsTla(entry, "main.mjs", runtime, {
        isModule: true,
        system: makeSystem(),
      });
      const coldCode = cold.loadModule("ProgramCode") ?? "";

      process.env.TLA_TS_MODULE_UNITS = "1";
      const populated = compileToJsTla(entry, "main.mjs", runtime, {
        isModule: true,
        system: makeSystem(),
      });
      expect(populated.loadModule("ProgramCode")).toBe(coldCode);

      // Force reload from on-disk binary files (empty memory map).
      clearMemoryModuleUnits();
      const warmDisk = compileToJsTla(entry, "main.mjs", runtime, {
        isModule: true,
        system: makeSystem(),
      });
      expect(warmDisk.loadModule("ProgramCode")).toBe(coldCode);

      // Memory-warm hit.
      const warmMem = compileToJsTla(entry, "main.mjs", runtime, {
        isModule: true,
        system: makeSystem(),
      });
      expect(warmMem.loadModule("ProgramCode")).toBe(coldCode);

      const result = await check({ ...warmDisk, workers: 1 });
      expect(result.status).toBe("success");
    });
  });

  it("infers the same function names on cold, disk-warm and memory-warm compiles", async () => {
    await withIsolatedUnitDir(async () => {
      const files = new Map([
        ["package.json", JSON.stringify({ name: "unit-names", type: "module" })],
        [
          "dep.cjs",
          "const a = {};\nfunction Foo() { a.b = function () { return new Error(); }; }\nFoo();\nmodule.exports = a;\n",
        ],
      ]);
      const getOutcome = async (frame: string) => {
        const entry = `import a from "./dep.cjs";\nconst line = (a.b().stack ?? "").split("\\n")[1] ?? "";\nif (!line.startsWith(${JSON.stringify(frame)}) || !line.endsWith("dep.cjs:2:45)")) throw new Error(line);\n`;
        const program = compileToJsTla(entry, "main.mjs", runtime, {
          isModule: true,
          system: createMemorySystem(files, { fileName: "main.mjs", source: entry }),
        });
        const result = await check({ ...program, workers: 1 });
        return { code: program.loadModule("ProgramCode"), status: result.status };
      };

      delete process.env.TLA_TS_MODULE_UNITS;
      const cold = await getOutcome("    at Foo.a.b (");
      expect(cold.status).toBe("success");

      process.env.TLA_TS_MODULE_UNITS = "1";
      expect(await getOutcome("    at Foo.a.b (")).toEqual(cold);
      clearMemoryModuleUnits();
      expect(await getOutcome("    at Foo.a.b (")).toEqual(cold);
      expect(await getOutcome("    at Foo.a.b (")).toEqual(cold);
      expect((await getOutcome("    at a.b (")).status).not.toBe("success");
    });
  });

  it("invalidates units when environment variables or cross-file assumptions change", async () => {
    await withIsolatedUnitDir(async () => {
      const baseFiles = new Map([
        ["package.json", JSON.stringify({ name: "unit-inv", type: "module" })],
        [
          "env-dep.cjs",
          'const mode = process.env.TLA_TS_TEST_FLAG === "yes" ? 1 : 2;\nmodule.exports = { mode };\n',
        ],
        [
          "occ-dep.cjs",
          "const box = { onlyOnceName: function () { return 7; } };\nmodule.exports = { fn: box.onlyOnceName };\n",
        ],
      ]);
      const makeSys = (entrySource: string, flagValue: string | undefined) => {
        const base = createMemorySystem(baseFiles, { fileName: "main.mjs", source: entrySource });
        return {
          ...base,
          getEnvironmentVariable: (name: string) =>
            name === "TLA_TS_TEST_FLAG" ? flagValue : base.getEnvironmentVariable(name),
        };
      };

      const entry1 =
        'import envDep from "./env-dep.cjs";\nimport occDep from "./occ-dep.cjs";\nexport const v = envDep.mode + occDep.fn();\n';
      const compiledYes = compileToJsTla(entry1, "main.mjs", runtime, {
        isModule: true,
        system: makeSys(entry1, "yes"),
      });
      clearMemoryModuleUnits();
      // Changing custom env var must invalidate envReads assumption and match cold compile.
      const compiledNoWarm = compileToJsTla(entry1, "main.mjs", runtime, {
        isModule: true,
        system: makeSys(entry1, "no"),
      });
      delete process.env.TLA_TS_MODULE_UNITS;
      const compiledNoCold = compileToJsTla(entry1, "main.mjs", runtime, {
        isModule: true,
        system: makeSys(entry1, "no"),
      });
      process.env.TLA_TS_MODULE_UNITS = "1";
      expect(compiledNoWarm.loadModule("ProgramCode")).toBe(
        compiledNoCold.loadModule("ProgramCode"),
      );
      expect(compiledYes.loadModule("ProgramCode")).not.toBe(
        compiledNoWarm.loadModule("ProgramCode"),
      );

      // Adding another occurrence of `onlyOnceName` in entry must invalidate checkedOccSingle.
      const entry2 =
        'import envDep from "./env-dep.cjs";\nimport occDep from "./occ-dep.cjs";\nconst onlyOnceName = 1;\nexport const v = envDep.mode + occDep.fn() + onlyOnceName;\n';
      clearMemoryModuleUnits();
      const warmEntry2 = compileToJsTla(entry2, "main.mjs", runtime, {
        isModule: true,
        system: makeSys(entry2, "yes"),
      });
      delete process.env.TLA_TS_MODULE_UNITS;
      const coldEntry2 = compileToJsTla(entry2, "main.mjs", runtime, {
        isModule: true,
        system: makeSys(entry2, "yes"),
      });
      process.env.TLA_TS_MODULE_UNITS = "1";
      expect(warmEntry2.loadModule("ProgramCode")).toBe(coldEntry2.loadModule("ProgramCode"));
    });
  });

  it("computes the facts of shared modules again when a config overrides another definition", async () => {
    const names = Array.from({ length: 14 }, (_value, index) => `price${index}`);
    const modules = new Map(
      names.map((name) => [
        `${name}.mjs`,
        `export const ${name} = (cart) => { try { return { size: cart.size }; } catch (error) { return error; } };\n`,
      ]),
    );
    const source = `${names.map((name) => `import { ${name} } from "./${name}.mjs";\n`).join("")}price0({ size: 1 });\n`;
    const getFacts = (override: string) => {
      const compiled = compileToJsTla(source, "main.mjs", runtime, {
        isModule: true,
        system: createMemorySystem(modules, { fileName: "main.mjs", source }),
      });
      const linked = createEnvironment(parseConfig(`${compiled.config}\n${override}`), {
        source: compiled.source,
        loadModule: compiled.loadModule,
        preparedModules: compiled.preparedModules,
        isSanyAccepted: true,
        print: () => {},
        files: {
          readFile: undefined,
          writeFile: undefined,
          appendFile: undefined,
          makeDirectory: undefined,
        },
      });
      return Array.from(linked.environment.facts.rows);
    };
    const first = "CONSTANT Undefined <- Print";
    const second = "CONSTANT NoAttributes <- Print";
    let fresh: number[] = [];
    await withIsolatedUnitDir(() => {
      fresh = getFacts(second);
    });
    await withIsolatedUnitDir(() => {
      expect(getFacts(first)).not.toEqual(fresh);
      expect(getFacts(second)).toEqual(fresh);
    });
  });

  const sharedModules = new Map([
    ["price.mjs", "export const price = 1;\n"],
    ["tax.mjs", "export const tax = 2;\n"],
    ["fee.mjs", "export const fee = 3;\n"],
    [
      "total.mjs",
      'import { price } from "./price.mjs";\nimport { tax } from "./tax.mjs";\nimport { fee } from "./fee.mjs";\nexport const total = price + tax + fee;\n',
    ],
  ]);
  const compileScript = (fileName: string, source: string) =>
    compileToJsTla(source, fileName, runtime, {
      system: createMemorySystem(sharedModules, { fileName, source }),
    });
  const importTotal =
    'import("./total.mjs").then((module) => { if (module.total !== 6) throw new Error("wrong total"); });\n';

  it("defines each entry script's own module when two scripts import the same modules", async () => {
    await withIsolatedUnitDir(async () => {
      for (const fileName of ["cart.js", "receipt.js"]) {
        const result = await check({ ...compileScript(fileName, importTotal), workers: 1 });
        expect(result.status).toBe("success");
      }
    });
  });

  it("resolves a changed entry script's own imports when it loads the same modules", async () => {
    const changed = `${importTotal}import("./price.mjs").then((module) => { if (module.price !== 1) throw new Error("wrong price"); });\n`;
    let fresh: string | undefined;
    await withIsolatedUnitDir(() => {
      fresh = compileScript("cart.js", changed).loadModule("ProgramCode");
    });
    await withIsolatedUnitDir(async () => {
      const first = await check({ ...compileScript("cart.js", importTotal), workers: 1 });
      expect(first.status).toBe("success");
      const compiled = compileScript("cart.js", changed);
      expect(compiled.loadModule("ProgramCode")).toBe(fresh);
      const result = await check({ ...compiled, workers: 1 });
      expect(result.status).toBe("success");
    });
  });

  it("evaluates a spec again when its root or a module it extends changes", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-startup-cache-"));
    try {
      writeFileSync(
        join(directory, "check.mjs"),
        `import { check, compile } from ${JSON.stringify(pathToFileURL(join(PACKAGE, "dist/index.js")).href)};
const spec = await compile({
  source: "let count = 0;\\nexport const add = () => { count = 1; };",
  fileName: "main.ts",
});
const getFacts = (size) => "Size == Cardinality(1.." + size + ")\\nASSUME Size = " + size;
for (const size of [1, 2]) {
  const root = await check({
    ...spec,
    source: spec.source.replace(/\\n=+\\s*$/, "\\n" + getFacts(size) + "\\n====\\n"),
  });
  const extended = await check({
    ...spec,
    source: spec.source.replace("ProgramCode\\n", "ProgramCode, Facts\\n"),
    loadModule: (name) =>
      name === "Facts"
        ? "---- MODULE Facts ----\\nEXTENDS FiniteSets, Naturals\\n" + getFacts(size) + "\\n====\\n"
        : spec.loadModule(name),
  });
  console.log(size, root.status, extended.status);
}
`,
      );
      const result = spawnSync(process.execPath, [join(directory, "check.mjs")], {
        cwd: directory,
        encoding: "utf8",
        env: {
          ...process.env,
          TLA_TS_MODULE_UNITS: "1",
          TLA_TS_UNIT_DIR: join(directory, "units"),
        },
      });
      expect(result.stderr).toBe("");
      expect(result.stdout).toBe("1 success success\n2 success success\n");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("checks HourClock with one worker after two workers cached its startup values", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-startup-cache-"));
    try {
      const clock = readFileSync(
        join(PACKAGE, "tests/fixtures/typescript/examples/hour-clock/hour-clock.ts"),
        "utf8",
      );
      const names = Array.from({ length: 4096 }, (_value, index) => `void "word${index}";\n`);
      writeFileSync(join(directory, "hour-clock.ts"), names.join("") + clock);
      for (const workers of ["2", "1"]) {
        const result = spawnSync(
          process.execPath,
          [join(PACKAGE, "dist/cli.js"), "-workers", workers, "hour-clock.ts"],
          {
            cwd: directory,
            encoding: "utf8",
            env: {
              ...process.env,
              TLA_TS_MODULE_UNITS: "1",
              TLA_TS_UNIT_DIR: join(directory, "units"),
            },
          },
        );
        expect([result.status, result.stderr]).toEqual([0, ""]);
        expect(result.stdout).toContain("24 states generated, 12 distinct states found");
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps each build's units from every other build", () => {
    const buildId = getBuildId();
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-unit-builds-"));
    const getBuild = (stamp: string) => {
      const build = join(directory, stamp);
      cpSync(join(PACKAGE, "dist"), join(build, "dist"), { recursive: true });
      cpSync(join(PACKAGE, "package.json"), join(build, "package.json"));
      symlinkSync(join(PACKAGE, "ecmascript"), join(build, "ecmascript"));
      symlinkSync(join(PACKAGE, "node_modules"), join(build, "node_modules"));
      for (const name of readdirSync(join(build, "dist"))) {
        if (extname(name) !== ".js" && extname(name) !== ".cjs") continue;
        const path = join(build, "dist", name);
        writeFileSync(path, readFileSync(path, "utf8").replaceAll(buildId, stamp));
      }
      return build;
    };
    const units = join(directory, "units");
    const runIn = (build: string) =>
      spawnSync(process.execPath, [join(build, "dist/cli.js"), "main.mjs"], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, TLA_TS_MODULE_UNITS: "1", TLA_TS_UNIT_DIR: units },
      });
    const getUnitKinds = () =>
      readdirSync(units, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => extname(entry.name))
        .toSorted();
    try {
      writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
      writeFileSync(join(directory, "lib.mjs"), "export const label = `v${1 + 2}`;\n");
      writeFileSync(
        join(directory, "main.mjs"),
        'import { label } from "./lib.mjs";\nif (label !== "v3") throw new Error(label);\n',
      );
      const first = runIn(getBuild(buildId));
      expect([first.status, first.stderr]).toEqual([0, ""]);
      expect(first.stdout).toContain("No error has been found.");
      const firstKinds = getUnitKinds();
      expect(firstKinds).toEqual(expect.arrayContaining([".tlm", ".tlp", ".tlu"]));
      const second = runIn(getBuild(createHash("sha256").update(buildId).digest("hex")));
      expect([second.status, second.stderr]).toEqual([0, ""]);
      expect(second.stdout).toContain("No error has been found.");
      expect(getUnitKinds()).toEqual([...firstKinds, ...firstKinds].toSorted());
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  describe("keep the unit cache for its owner only", () => {
    const withModel = (
      run: (
        units: string,
        checkModel: () => ReturnType<typeof spawnSync>,
        directory: string,
      ) => void,
    ) => {
      const directory = mkdtempSync(join(tmpdir(), "tla-ts-unit-owner-"));
      const units = join(directory, "units");
      try {
        writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
        writeFileSync(join(directory, "main.mjs"), "export const isOk = () => true;\n");
        run(
          units,
          () =>
            spawnSync(
              "/bin/sh",
              [
                "-c",
                'umask 0; exec "$@"',
                "sh",
                process.execPath,
                join(PACKAGE, "dist/cli.js"),
                "main.mjs",
              ],
              {
                cwd: directory,
                encoding: "utf8",
                env: { ...process.env, TLA_TS_MODULE_UNITS: "1", TLA_TS_UNIT_DIR: units },
              },
            ),
          directory,
        );
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    };
    const getMode = (path: string) => statSync(path).mode & 0o777;

    it("creates directories and files that no other user can open", () => {
      withModel((units, checkModel) => {
        const result = checkModel();
        expect([result.status, result.stderr]).toEqual([0, ""]);
        const entries = readdirSync(units, { recursive: true, withFileTypes: true });
        const getModes = (isFile: boolean) =>
          entries
            .filter((entry) => entry.isFile() === isFile)
            .map((entry) => getMode(join(entry.parentPath, entry.name)));
        expect(new Set([getMode(units), ...getModes(false)])).toEqual(new Set([0o700]));
        expect(new Set(getModes(true))).toEqual(new Set([0o600]));
      });
    });

    it.each(["755", "770", "701"])("writes nothing to a directory of mode %s", (digits) => {
      const mode = Number.parseInt(digits, 8);
      withModel((units, checkModel) => {
        mkdirSync(units);
        chmodSync(units, mode);
        const result = checkModel();
        expect([result.status, result.stderr]).toEqual([0, ""]);
        expect(readdirSync(units)).toEqual([]);
        expect(getMode(units)).toBe(mode);
      });
    });

    it("writes nothing through a symbolic link", () => {
      withModel((units, checkModel, directory) => {
        const target = join(directory, "target");
        mkdirSync(target, { mode: 0o700 });
        symlinkSync(target, units);
        const result = checkModel();
        expect([result.status, result.stderr]).toEqual([0, ""]);
        expect(readdirSync(target)).toEqual([]);
      });
    });

    it("reads nothing from a directory that other users can open", () =>
      withIsolatedUnitDir((directory) => {
        saveCachedDomTablesJson("key", '{"saved":true}');
        const load = () => {
          clearMemoryModuleUnits();
          return loadCachedDomTablesJson("key");
        };
        expect(load()).toBe('{"saved":true}');
        chmodSync(directory, 0o755);
        expect(load()).toBeUndefined();
        chmodSync(directory, 0o700);
        expect(load()).toBe('{"saved":true}');
      }));
  });

  it("removes the two oldest builds beyond eight when a new build first writes its units", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-unit-limit-"));
    const units = join(directory, "units");
    const getBuildDir = (index: number) =>
      join(units, `v${1 + (index % 3)}`, String(index).padStart(64, "0"));
    const isKept = (index: number) => existsSync(join(getBuildDir(index), "unit.tlu"));
    const run = () =>
      spawnSync(process.execPath, [join(PACKAGE, "dist/cli.js"), "main.mjs"], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, TLA_TS_MODULE_UNITS: "1", TLA_TS_UNIT_DIR: units },
      });
    try {
      writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
      writeFileSync(join(directory, "main.mjs"), "export const value = 1;\n");
      mkdirSync(units, { mode: 0o700 });
      const indices = Array.from({ length: 11 }, (_value, index) => index);
      for (const index of indices) {
        mkdirSync(getBuildDir(index), { recursive: true });
        writeFileSync(join(getBuildDir(index), "unit.tlu"), "");
        utimesSync(getBuildDir(index), 1000 + index, 1000 + index);
      }
      mkdirSync(join(units, "v1", "notes"));
      expect(run().stderr).toBe("");
      expect(indices.filter(isKept)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(existsSync(join(units, "v1", "notes"))).toBe(true);
      expect(run().stderr).toBe("");
      expect(indices.filter(isKept)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  const getSavedModel = (directory: string) => {
    const units = join(directory, "units");
    const run = (cli: string) =>
      spawnSync(process.execPath, [cli, "-noTE", "-workers", "1", "model.ts"], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, TLA_TS_MODULE_UNITS: "1", TLA_TS_UNIT_DIR: units },
      });
    writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
    const steps = Array.from(
      { length: 100 },
      (_value, index) => `(value: number) => (value + ${index}) % 7`,
    );
    writeFileSync(
      join(directory, "model.ts"),
      `const steps = [${steps.join(", ")}];\nlet total = 1;\nexport const add = () => { total = steps[total](total); };\nexport const isSmall = () => total < 7;\n`,
    );
    const first = run(join(PACKAGE, "dist/cli.js"));
    expect([first.status, first.stderr]).toEqual([0, ""]);
    const images = readdirSync(units, { recursive: true, encoding: "utf8" }).filter(
      (path) => extname(path) === ".tlp",
    );
    expect(images.length).toBe(1);
    return { image: join(units, images[0]), run };
  };

  it("checks a program whose saved units are deleted once it has loaded them", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-deleted-units-"));
    try {
      const saved = getSavedModel(directory);
      const removal = join(directory, "remove-units.mjs");
      writeFileSync(
        removal,
        `import { rmSync } from "node:fs";
const { log } = console;
console.log = (...values) => {
  log(...values);
  if (String(values[0]).startsWith("Parsing file")) rmSync(process.env.TLA_TS_UNIT_DIR, { recursive: true, force: true });
};
`,
      );
      const build = join(directory, "build");
      cpSync(join(PACKAGE, "dist"), join(build, "dist"), { recursive: true });
      for (const name of ["package.json", "ecmascript", "node_modules"]) {
        symlinkSync(join(PACKAGE, name), join(build, name));
      }
      writeFileSync(
        join(build, "dist/cli.js"),
        readFileSync(join(PACKAGE, "dist/cli.js"), "utf8").replace(
          "\n",
          `\nimport ${JSON.stringify(removal)};\n`,
        ),
      );
      const second = saved.run(join(build, "dist/cli.js"));
      expect(existsSync(saved.image)).toBe(false);
      expect([second.status, second.stderr]).toEqual([0, ""]);
      expect(second.stdout).toContain("No error has been found.");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("compiles a program again when its saved image is cut short", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-cut-image-"));
    try {
      const saved = getSavedModel(directory);
      truncateSync(saved.image, statSync(saved.image).size - 1);
      const second = saved.run(join(PACKAGE, "dist/cli.js"));
      expect([second.status, second.stderr]).toEqual([0, ""]);
      expect(second.stdout).toContain("No error has been found.");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reuses .tle warm entry manifests across unrelated env changes and invalidates on file edits", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-entry-cache-"));
    const units = join(directory, "units");
    const run = (extraEnv: Record<string, string> = {}) =>
      spawnSync(
        process.execPath,
        [join(PACKAGE, "dist/cli.js"), "-noTE", "-workers", "1", "model.ts"],
        {
          cwd: directory,
          encoding: "utf8",
          env: {
            ...process.env,
            TLA_TS_MODULE_UNITS: "1",
            TLA_TS_UNIT_DIR: units,
            ...extraEnv,
          },
        },
      );
    const listFilesByExt = (ext: string) =>
      readdirSync(units, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && extname(entry.name) === ext)
        .map((entry) => entry.name);
    try {
      writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
      writeFileSync(join(directory, "dep.ts"), "export const limit = 2;\n");
      writeFileSync(
        join(directory, "model.ts"),
        'import { limit } from "./dep.ts";\nlet count = 0;\nexport const inc = () => { if (count < limit) count++; };\nexport const ok = () => count <= limit;\n',
      );
      const first = run({ DUMMY_ENTRY_ENV: "1" });
      expect([first.status, first.stderr]).toEqual([0, ""]);
      expect(first.stdout).toContain("No error has been found.");
      expect(listFilesByExt(".tle").length).toBe(1);
      expect(listFilesByExt(".tlp").length).toBe(1);

      // Unrelated env var change still hits .tle and .tlp without creating duplicates.
      const second = run({ DUMMY_ENTRY_ENV: "2" });
      expect([second.status, second.stderr]).toEqual([0, ""]);
      expect(second.stdout).toContain("No error has been found.");
      expect(listFilesByExt(".tle").length).toBe(1);
      expect(listFilesByExt(".tlp").length).toBe(1);

      // Modifying an imported file invalidates .tle and produces the updated result.
      writeFileSync(join(directory, "dep.ts"), "export const limit = 0;\n");
      writeFileSync(
        join(directory, "model.ts"),
        'import { limit } from "./dep.ts";\nlet count = 0;\nexport const inc = () => { count = 1; };\nexport const ok = () => count <= limit;\n',
      );
      const third = run({ DUMMY_ENTRY_ENV: "3" });
      expect(third.status).not.toBe(0);
      expect(third.stdout).toContain("Invariant ok is violated.");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reuses a .tle warm entry manifest while NODE_ENV stays unset, and checks again once it is empty", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-entry-unset-"));
    const units = join(directory, "units");
    const run = (nodeEnv: string | undefined) =>
      spawnSync(
        process.execPath,
        [join(PACKAGE, "dist/cli.js"), "-noTE", "-workers", "1", "model.ts"],
        {
          cwd: directory,
          encoding: "utf8",
          env: {
            ...process.env,
            NODE_ENV: nodeEnv,
            TLA_TS_MODULE_UNITS: "1",
            TLA_TS_UNIT_DIR: units,
          },
        },
      );
    const getEntryTime = () => {
      const entries = readdirSync(units, { recursive: true, encoding: "utf8" }).filter((path) =>
        path.endsWith(".tle"),
      );
      expect(entries.length).toBe(1);
      return statSync(join(units, entries[0])).mtimeMs;
    };
    try {
      writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
      writeFileSync(join(directory, "dep.ts"), "export const limit = 2;\n");
      writeFileSync(
        join(directory, "model.ts"),
        'import { limit } from "./dep.ts";\nlet count = 0;\nexport const inc = () => { if (count < limit) count++; };\nexport const ok = () => count <= limit;\n',
      );
      expect(run(undefined).status).toBe(0);
      const written = getEntryTime();
      expect(run(undefined).status).toBe(0);
      expect(getEntryTime()).toBe(written);
      expect(run("").status).toBe(0);
      expect(getEntryTime()).not.toBe(written);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("checks again when a Node hook redirects an import after a warm entry manifest", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-entry-hook-"));
    const units = join(directory, "units");
    const run = (nodeArguments: string[]) =>
      spawnSync(process.execPath, [...nodeArguments, "model.ts"], {
        cwd: directory,
        encoding: "utf8",
        env: {
          ...process.env,
          NODE_ENV: "production",
          TLA_TS_MODULE_UNITS: "1",
          TLA_TS_UNIT_DIR: units,
        },
      });
    const cli = [join(PACKAGE, "dist/cli.js"), "-noTE", "-workers", "1"];
    try {
      writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
      writeFileSync(join(directory, "dep.ts"), "export const limit = 2;\n");
      writeFileSync(
        join(directory, "other.ts"),
        'export const limit = 3;\nconsole.log("other.ts");\n',
      );
      writeFileSync(
        join(directory, "loader.mjs"),
        'import { registerHooks } from "node:module";\nregisterHooks({\n  resolve: (specifier, context, next) =>\n    next(specifier === "./dep.ts" ? "./other.ts" : specifier, context),\n});\n',
      );
      writeFileSync(
        join(directory, "model.ts"),
        'import { limit } from "./dep.ts";\nlet count = 0;\nexport const inc = () => { if (count < limit) count++; };\nexport const ok = () => count <= limit;\n',
      );
      expect(run(["--import", "./loader.mjs"]).stdout).toBe("other.ts\n");
      const plain = run(cli);
      expect([plain.status, plain.stderr]).toEqual([0, ""]);
      const hooked = run(["--import", "./loader.mjs", ...cli]);
      rmSync(units, { recursive: true, force: true });
      const cold = run(["--import", "./loader.mjs", ...cli]);
      expect(cold.stderr).toContain("tla-ts can't read the types of a module that Node loads");
      expect([hooked.status, hooked.stdout, hooked.stderr]).toEqual([
        cold.status,
        cold.stdout,
        cold.stderr,
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("persists .tlj compiled fragments on run 1, upgrades V8 bytecode on run 2, and reuses them on run 3", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-frag-cache-"));
    const units = join(directory, "units");
    const run = () =>
      spawnSync(
        process.execPath,
        [join(PACKAGE, "dist/cli.js"), "-noTE", "-workers", "1", "model.ts"],
        {
          cwd: directory,
          encoding: "utf8",
          env: { ...process.env, TLA_TS_MODULE_UNITS: "1", TLA_TS_UNIT_DIR: units },
        },
      );
    const getTljPaths = () =>
      readdirSync(units, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && extname(entry.name) === ".tlj")
        .map((entry) => join(entry.parentPath, entry.name));
    try {
      writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
      writeFileSync(join(directory, "dep.ts"), "export let limit = 3;\n");
      writeFileSync(
        join(directory, "model.ts"),
        'import { limit } from "./dep.ts";\nlet x = 0;\nexport const step = () => { if (x < limit) x += 1; };\nexport const inv = () => x <= limit;\n',
      );
      const first = run();
      expect([first.status, first.stderr]).toEqual([0, ""]);
      expect(first.stdout).toContain("No error has been found.");
      const tljAfter1 = getTljPaths();
      expect(tljAfter1.length).toBe(1);
      const sizeAfter1 = readFileSync(tljAfter1[0]).byteLength;

      const second = run();
      expect([second.status, second.stderr]).toEqual([0, ""]);
      expect(second.stdout).toContain("No error has been found.");
      const tljAfter2 = getTljPaths();
      expect(tljAfter2.length).toBe(1);
      const sizeAfter2 = readFileSync(tljAfter2[0]).byteLength;
      expect(sizeAfter2).toBeGreaterThan(sizeAfter1);

      const third = run();
      expect([third.status, third.stderr]).toEqual([0, ""]);
      expect(third.stdout).toContain("No error has been found.");
      expect(third.stdout).toContain("4 distinct states found");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("caches .tls startup snapshots only with TLA_TS_MODULE_UNITS=1, and invalidates them on file edits", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-startup-cache-"));
    const units = join(directory, "units");
    const run = (extraEnv: Record<string, string | undefined> = {}) =>
      spawnSync(
        process.execPath,
        [join(PACKAGE, "dist/cli.js"), "-noTE", "-workers", "1", "model.ts"],
        {
          cwd: directory,
          encoding: "utf8",
          env: {
            ...process.env,
            TLA_TS_MODULE_UNITS: "1",
            TLA_TS_UNIT_DIR: units,
            ...extraEnv,
          },
        },
      );
    const listTls = () =>
      readdirSync(units, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && extname(entry.name) === ".tls")
        .map((entry) => entry.name);
    try {
      writeFileSync(join(directory, "package.json"), JSON.stringify({ type: "module" }));
      writeFileSync(join(directory, "dep.ts"), "export const limit = 2;\n");
      writeFileSync(
        join(directory, "model.ts"),
        'import { limit } from "./dep.ts";\nlet x = 0;\nexport const step = () => { if (x < limit) x += 1; };\nexport const inv = () => x <= limit;\n',
      );
      const disabled = run({ TLA_TS_MODULE_UNITS: undefined });
      expect([disabled.status, disabled.stderr]).toEqual([0, ""]);
      expect(disabled.stdout).toContain("3 distinct states found");
      expect(existsSync(units)).toBe(false);

      const first = run();
      expect([first.status, first.stderr]).toEqual([0, ""]);
      expect(first.stdout).toContain("3 distinct states found");
      const tlsAfter1 = listTls();
      expect(tlsAfter1.length).toBe(1);
      const tlsFile = readdirSync(units, { recursive: true, withFileTypes: true }).find(
        (entry) => entry.isFile() && extname(entry.name) === ".tls",
      );
      expect(tlsFile).toBeDefined();
      const tlsRaw = readFileSync(join(tlsFile!.parentPath, tlsFile!.name));
      const tlsMetaLen = new DataView(tlsRaw.buffer, tlsRaw.byteOffset, tlsRaw.byteLength).getInt32(
        8,
        true,
      );
      const tlsMeta = JSON.parse(tlsRaw.subarray(28, 28 + tlsMetaLen).toString("utf8")) as {
        is?: number;
        iw?: number;
      };
      expect(tlsMeta.is).toBe(1);
      expect(tlsMeta.iw).toBe(1);

      const second = run();
      expect([second.status, second.stderr]).toEqual([0, ""]);
      expect(second.stdout).toContain("3 distinct states found");
      expect(listTls()).toEqual(tlsAfter1);

      writeFileSync(join(directory, "dep.ts"), "export const limit = 4;\n");
      const third = run();
      expect([third.status, third.stderr]).toEqual([0, ""]);
      expect(third.stdout).toContain("5 distinct states found");
      expect(listTls().length).toBe(2);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
