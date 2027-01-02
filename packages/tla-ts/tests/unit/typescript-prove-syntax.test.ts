import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { getProgramProof } from "../../src/typescript/program-proof";
import { DIST_CLI } from "./cli-harness";

const getProof = (source: string, files?: ReadonlyMap<string, string>, fileName = "/spec.ts") =>
  getProgramProof({ source, files, fileName });

const CLAIM = "export const isRight = () => size >= 0;\n";

describe("prove refuses a program that doesn't parse", () => {
  it.each([
    [
      "a call that doesn't end",
      `let size = 0;\nexport const add = () => { size = Math.max(size, 1 };\n${CLAIM}`,
      "/spec.ts:2:52 ',' expected.",
    ],
    [
      "two numbers in a row",
      `let size = 0;\nexport const add = () => { size = 1 2; };\n${CLAIM}`,
      "/spec.ts:2:37 ';' expected.",
    ],
    [
      "a brace that nothing opens",
      `let size = 0;\nexport const add = () => { size = 1; }};\n${CLAIM}`,
      "/spec.ts:2:39 Declaration or statement expected.",
    ],
    [
      "a string that doesn't end",
      `let size = 0;\nexport const add = () => { size = 1; };\n${CLAIM}let word = "a;\n`,
      "/spec.ts:4:15 Unterminated string literal.",
    ],
    [
      "a law that doesn't parse",
      'import { TLA } from "tla";\nTLA.forall((size: number) => { const same = size 1; return same === size; });\n',
      /^\/spec\.ts:2:\d+ ',' expected\.$/,
    ],
  ])("refuses %s", async (_title, source, message) => {
    await expect(getProof(source)).rejects.toThrow(message);
  });

  it("refuses a file that the program imports", async () => {
    const source = `import { add } from "./add.ts";\nlet size = 0;\nexport const step = () => { size = add(size); };\n${CLAIM}`;
    const getWith = (add: string) => getProof(source, new Map([["/add.ts", add]]));
    await expect(
      getWith("export const add = (size: number) => size + 1;\n"),
    ).resolves.toBeDefined();
    await expect(getWith("export const add = (size: number) => size + 1 1;\n")).rejects.toThrow(
      "/add.ts:1:47 ',' expected.",
    );
  });

  it.each([
    [
      "a private name after ?.",
      "class Count { #size = 1; static read(count?: Count) { return count?.#size ?? 0; } }",
      "Count.read(new Count())",
    ],
    ["a function type in a union", "let last: null | () => void = null;", "last === null ? 1 : 0"],
    [
      "a function type in an intersection",
      "let last: null | (object & () => void) = null;",
      "last === null ? 1 : 0",
    ],
    ["a letter of a new Unicode version", "const _\u0897 = 1;", "size + 1"],
    ["a field named with an escape", "class Box { st\\u0061tic\n size = 1; }", "size + 1"],
    ["a type parameter named in", "type Kept<in in> = 1;", "size + 1"],
    [
      "a type parameter named in beside an enum",
      "enum Mode { on, off }\ntype Kept<in in> = 1;",
      "size + 1",
    ],
  ])("proves %s, which Node parses and TypeScript reports", async (_title, declaration, next) => {
    const source = `let size = 0;\n${declaration}\nexport const step = () => { size = ${next}; };\n${CLAIM}`;
    expect((await getProof(source)).isCompiled).toBe(false);
  });

  it("proves a program that imports a file with a variable named await", async () => {
    const source = `import { bump } from "./bump.cjs";\nlet size = 0;\nexport const step = () => { size = bump(size); };\n${CLAIM}`;
    const bump = "var await = 1; var kept = await; exports.bump = (by) => by + 1;\n";
    const files = new Map([["/bump.cjs", bump]]);
    await expect(getProof(source, files, "/spec.mjs")).resolves.toBeDefined();
  });

  it("refuses a variable named await in an ES module", async () => {
    const source = `var await = 1; var kept = await;\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`;
    await expect(getProof(source, undefined, "/spec.mjs")).rejects.toThrow("Expression expected.");
  });

  it.each(["/spec.mjs", "/spec.ts"])("refuses a legacy octal in the ES module %s", async (path) => {
    const source = `const eight = 010;\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`;
    await expect(getProof(source, undefined, path)).rejects.toThrow(
      "Octal literals are not allowed.",
    );
  });

  const getImporting = (start: string) => {
    const source = `import { bump } from "./bump.cjs";\nlet size = 0;\nexport const step = () => { size = bump(size); };\n${CLAIM}`;
    const bump = `${start}const eight = 010; exports.bump = (by) => by + 1;\n`;
    return getProof(source, new Map([["/bump.cjs", bump]]), "/spec.mjs");
  };

  it("proves a program that imports a CommonJS file with a legacy octal", async () => {
    await expect(getImporting("")).resolves.toBeDefined();
  });

  it("refuses a legacy octal in an imported strict CommonJS file", async () => {
    await expect(getImporting('"use strict"; ')).rejects.toThrow(
      "/bump.cjs:1:29 Octal literals are not allowed.",
    );
  });

  const getWithJsx = (jsx: string, declaration: string) =>
    getProof(
      `const view = (a: number) => ${jsx};\n${declaration}\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`,
      undefined,
      "/spec.tsx",
    );

  it.each([
    ["<b>{a}</b>", "let last: null | () => void = null;"],
    ["<b>{a}</b>", "type Kept<in in> = 1;"],
    ["<b>{a}</b>", "const _\u0897 = 1; const pick = <T,>(value: T) => <></>;"],
    [
      "<b title={a} {...{ a }}>{/* none */}{[a].map((b: null | () => void) => <i>{b}</i>)}</b>",
      "type Kept<in in> = 1;",
    ],
  ])("proves the JSX %s beside %s, which Node can't read", async (jsx, declaration) => {
    await expect(getWithJsx(jsx, declaration)).resolves.toBeDefined();
  });

  it.each([
    ["<b>{a}</b>", "const most = Math.max(1, 2;"],
    ["<b>{Math.max(a, 1}</b>", "const last = 1;"],
    ["<b>{[a].map((b) => <i>{Math.max(b, 1}</i>)}</b>", "const last = 1;"],
    ["<b>{a;}</b>", "const last = 1;"],
    ["<b>{a a}</b>", "const last = 1;"],
    ["<b>{a</b>", "const last = 1;"],
    ["<b>{a}</i>", "const last = 1;"],
    ["<b title=>{a}</b>", "const last = 1;"],
    ["<b>{a}", "const last = 1;"],
  ])("refuses the JSX %s beside %s", async (jsx, declaration) => {
    await expect(getWithJsx(jsx, declaration)).rejects.toThrow(
      /^\/spec\.tsx:\d+:\d+ (?!tla-ts can't)/,
    );
  });

  it.each([
    ["a write to a private name after ?.", "o?.#x = 1"],
    ["type arguments after ?.", "o?.b<number>.c"],
  ])("refuses %s in code that no claim reads", async (_title, code) => {
    const source = `class Box { #x = 1; b: any; static change(o: Box) { ${code}; } }\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`;
    await expect(getProof(source)).rejects.toThrow("/spec.ts:1:");
  });

  it("refuses a missing parenthesis beside an enum", async () => {
    const source = `enum Mode { on, off }\nlet size = 0;\nexport const add = () => { size = Math.max(size, 1 };\n${CLAIM}`;
    await expect(getProof(source)).rejects.toThrow("/spec.ts:3:52 ',' expected.");
  });

  it("refuses a JavaScript file", async () => {
    const source = `let size = 0;\nexport const add = () => { size = Math.max(size, 1 };\n${CLAIM}`;
    await expect(getProof(source, undefined, "/spec.js")).rejects.toThrow(
      "/spec.js:2:52 ',' expected.",
    );
  });

  it.each([
    ["two constants", "const last = 1;\nconst last = 2;"],
    ["a let and a function", "let last = 1;\nfunction last() {}"],
    [
      "two lets in a function",
      "export const get = () => {\n let last = 1; let last = 2; return last; };",
    ],
  ])("refuses %s of one name", async (_title, declarations) => {
    await expect(
      getProof(
        `let size = 0;\n${declarations}\nexport const step = () => { size += 1; };\n${CLAIM}`,
      ),
    ).rejects.toThrow(/^\/spec\.ts:\d:\d+ (?!tla-ts can't)/);
  });

  it.each([
    ["two vars", "var last = 1;\nvar last = 2;"],
    ["two types", "type Last = 1;\ntype Last = 2;"],
    ["a type and an interface", "type Last = 1;\ninterface Last { size: number }"],
  ])("proves %s of one name, which Node reads", async (_title, declarations) => {
    await expect(
      getProof(
        `let size = 0;\n${declarations}\nexport const step = () => { size += 1; };\n${CLAIM}`,
      ),
    ).resolves.toBeDefined();
  });

  const getWithModule = (path: string, text: string, specifier = `.${path}`) => {
    const source = `import { bump } from "${specifier}";\nlet size = 0;\nexport const step = () => { size = bump(size); };\n${CLAIM}`;
    const types = "export const bump: (by: number) => number;\n";
    const files = new Map([
      [path, text],
      ["/part.d.mts", types],
      ["/node_modules/box/index.d.ts", types],
      [
        "/node_modules/box/package.json",
        JSON.stringify({
          name: "box",
          types: "./index.d.ts",
          exports: { types: "./index.d.ts", default: `./${path.split("/").at(-1)}` },
        }),
      ],
    ]);
    return getProof(source, files);
  };
  const MODULES: [string, string, string?][] = [
    ["/part.cjs", "exports.bump = (by) => by + 1;"],
    ["/part.mjs", "export const bump = (by) => by + 1;"],
    ["/node_modules/box/index.cjs", "exports.bump = (by) => by + 1;", "box"],
    ["/node_modules/box/index.mjs", "export const bump = (by) => by + 1;", "box"],
  ];

  it.each(MODULES)("proves a program that runs %s", async (path, text, specifier) => {
    await expect(getWithModule(path, text, specifier)).resolves.toBeDefined();
  });

  it.each(
    MODULES.flatMap((module) =>
      ["const last = 1; const last = 2;", "const last = Math.max(1, 2;"].map(
        (broken): [string, string, string | undefined] => [
          module[0],
          `${broken}\n${module[1]}`,
          module[2],
        ],
      ),
    ),
  )("refuses a program that runs %s with %s", async (path, text, specifier) => {
    await expect(getWithModule(path, text, specifier)).rejects.toThrow(`${path}:1:`);
  });

  it.each(["/part.mjs", "/node_modules/box/index.mjs"])(
    "refuses a type annotation in %s",
    async (path) => {
      const text = "const last: number = 1;\nexport const bump = (by) => by + last;";
      const specifier = path === "/part.mjs" ? "./part.mjs" : "box";
      await expect(getWithModule(path, text, specifier)).rejects.toThrow(
        `${path}:1:1 SyntaxError: Missing initializer in const declaration`,
      );
    },
  );

  const CONTRACT =
    "export const run = (step: number): any => 1;\nTLA.contract(run, ({ exit }) => exit.ok);\n";
  const MARK = "const mark = (value: any, context: any) => value;";

  it.each([
    ["a type assertion in angle brackets", "const last = <number>1;"],
    ["a parameter property", "class Item { constructor(public last = 1) {} }"],
    ["an import of a type without type", 'import { Held } from "./held.ts"; const last: Held = 1;'],
    [
      "an import of a type that has the name of a value",
      'import { Held } from "./held.ts"; const Held = 1;',
    ],
    ["an enum in an uncalled function", "export const get = () => { enum Mode { on, off } };"],
    [
      "a decorator in an uncalled function",
      `${MARK}\nexport const get = () => { @mark class Item {} };`,
    ],
    [
      "an accessor field in an uncalled function",
      "export const get = () => { class Item { accessor last = 1; } };",
    ],
    [
      "a using declaration in an uncalled function",
      "export const get = () => { using last = null; };",
    ],
  ])("keeps what the prover says of %s, which tsc compiles", async (_title, code) => {
    const source = `import { TLA } from "tla";\n${code}\n${CONTRACT}`;
    const files = new Map([["/held.ts", "export type Held = number;"]]);
    await expect(getProof(source, files)).resolves.toBeDefined();
  });

  it("refuses an enum with a private name, which tsc compiles to broken code", async () => {
    const source = `enum Mode { #on }\nlet size = 0;\nexport const step = () => { size = 1 - size; };\n${CLAIM}`;
    await expect(getProof(source)).rejects.toThrow("SyntaxError: ");
  });

  it("refuses a decorated class with a private name that nothing declares", async () => {
    const code = `${MARK}\nexport const get = () => { @mark class Item { last = this.#gone; } };`;
    const source = `import { TLA } from "tla";\n${code}\n${CONTRACT}`;
    await expect(getProof(source)).rejects.toThrow("SyntaxError: ");
  });

  it.each([
    ["an enum", "enum Mode { on, off = <number>4 }"],
    ["an exported enum", "export const enum Mode { on, off }"],
    ["a declared enum", "declare enum Mode { on, off }"],
  ])("proves a claim beside %s", async (_title, code) => {
    const source = `${code}\nlet size = 0;\nexport const step = () => { size = 1 - size; };\nexport const isSmall = () => size < 2;`;
    await expect(getProof(source)).resolves.toBeDefined();
  });

  it.each([
    ["an enum", "enum Mode { on, off }"],
    ["a namespace", "namespace Box { export const last = 1; }"],
    ["an import by require", 'import path = require("node:path");'],
    ["a decorator", `${MARK}\n@mark class Item {}`],
  ])("names %s as what the prover can't read, not as a syntax error", async (_title, code) => {
    const source = `import { TLA } from "tla";\n${code}\n${CONTRACT}`;
    await expect(getProof(source)).rejects.toThrow("tla-ts can't prove");
  });

  it.each([
    ["a parameter property", "class Item { constructor(public last = 1) {} }"],
    ["an angle bracket", "const held = <number>1;"],
    ["an enum", "enum Mode { on, off = <number>1 }"],
  ])("refuses a constant declared twice beside %s", async (_title, code) => {
    const source = `${code}\nconst last = 1;\nconst last = 2;\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`;
    await expect(getProof(source)).rejects.toThrow("has already been declared");
  });

  it.each([
    ["break without a loop", "break;"],
    ["a label twice", "a: { a: {} }"],
    ["super outside a method", "super.last;"],
    ["an undeclared private name", "({}).#last;"],
    ["a reserved name", "const package = 1;"],
    ["an assignment to an optional chain", "const o: any = {}; o?.last = 1;"],
    ["an assignment to a call", "const call = (): any => 1; call() = 1;"],
    ["an increment of a call", "const call = (): any => 1; call()++;"],
    ["a bad regular expression", "/(/;"],
  ])("refuses %s in code that no claim reads", async (_title, code) => {
    const source = `export const get = () => { ${code} };\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`;
    await expect(getProof(source)).rejects.toThrow(/^\/spec\.ts:\d+:\d+ (?!tla-ts can't)/);
  });

  it.each([
    [
      "an import twice",
      'import { held } from "./held.ts"; import { held } from "./held.ts"; const last = held;',
    ],
    [
      "an import and a constant of one name",
      'import { held } from "./held.ts"; const held = 2; const last = held;',
    ],
    ["an export twice", "export const held = 1; export { held };"],
  ])("refuses %s, though tsc's output has the name once", async (_title, code) => {
    const source = `import { TLA } from "tla";\n${code}\n${CONTRACT}`;
    const files = new Map([["/held.ts", "export const held = 1;"]]);
    await expect(getProof(source, files)).rejects.toThrow(/Identifier 'held'|Duplicate export/);
  });

  it.each([
    ["proves", "", undefined],
    ["refuses", "const last = 1; const last = 2;", "/part.mjs:"],
  ])("%s a program with a large module", async (_title, code, message) => {
    const padding = `export const pad = (by) => by;\n${"// padding\n".repeat(7000)}`;
    const proof = getWithModule(
      "/part.mjs",
      `${padding}${code}\nexport const bump = (by) => by + 1;`,
      "./part.mjs",
    );
    await (message === undefined
      ? expect(proof).resolves.toBeDefined()
      : expect(proof).rejects.toThrow(message));
  });

  const getWithSide = (side: string, text: string, packages: Record<string, string>) =>
    getProof(
      `import { TLA } from "tla";\nimport ".${side}";\n${CONTRACT}`,
      new Map([
        [side, `${text}\n`],
        ["/inner/held.ts", "export type Held = number;\n"],
        ...Object.entries(packages),
      ]),
    );
  const TYPELESS = "{}";
  const MODULE = '{"type":"module"}';
  const COMMON_JS = '{"type":"commonjs"}';

  it.each([
    ["a legacy octal", "js", "globalThis.noted = 010;"],
    ["a variable named arguments", "js", "var arguments = 1;"],
    ["a variable named arguments", "ts", "var arguments = 1;"],
    ["a variable named await", "js", "var await = 1;"],
    ["a variable named await", "ts", "var await = 1;"],
    ["a variable named static", "js", "var static = 1;"],
    ["a variable named static", "ts", "var static = 1;"],
    ["a parameter named twice", "js", "function both(one, one) { return one; }"],
    ["a parameter named twice", "ts", "function both(one, one) { return one; }"],
    ["a return outside a function", "js", "return;"],
  ])(
    "refuses %s in a .%s file only where the nearest package.json makes it a module",
    async (_title, extension, text) => {
      const side = `/inner/side.${extension}`;
      const getWith = (packages: Record<string, string>) => getWithSide(side, text, packages);
      const inner = "/inner/package.json";
      await expect(getWith({ "/package.json": MODULE })).rejects.toThrow(`${side}:1:`);
      await expect(getWith({ "/package.json": TYPELESS, [inner]: MODULE })).rejects.toThrow(
        `${side}:1:`,
      );
      await expect(getWith({})).resolves.toBeDefined();
      await expect(getWith({ "/package.json": TYPELESS })).resolves.toBeDefined();
      await expect(getWith({ "/package.json": COMMON_JS })).resolves.toBeDefined();
      await expect(getWith({ "/package.json": MODULE, [inner]: TYPELESS })).resolves.toBeDefined();
    },
  );

  it.each([
    ["a return outside a function", "ts", "return;", TYPELESS],
    ["a return outside a function", "ts", "return;", COMMON_JS],
    [
      "a strict name beside an import of a type",
      "ts",
      'import type { Held } from "./held.ts";\nvar arguments = 1;',
      COMMON_JS,
    ],
    [
      "a strict name beside an angle bracket",
      "ts",
      "const noted = <number>1;\nvar arguments = 1;",
      COMMON_JS,
    ],
    ["an export in a CommonJS file", "js", "export const noted = 1;", COMMON_JS],
    ["a variable named exports in a CommonJS file", "js", "const exports = 1;", COMMON_JS],
  ])("refuses %s (.%s)", async (_title, extension, text, manifest) => {
    await expect(
      getWithSide(`/inner/side.${extension}`, text, { "/package.json": manifest }),
    ).rejects.toThrow("SyntaxError: ");
  });

  it("proves a program whose CommonJS package has an export in a .ts file, which tsc compiles", async () => {
    await expect(
      getWithSide("/inner/side.ts", "export const noted = 1;", { "/package.json": COMMON_JS }),
    ).resolves.toBeDefined();
  });

  // With an option of its own, the CLI's thread has no module parser, so a child Node checks the modules.
  const THREADS: [string, string[]][] = [
    ["the CLI's thread", []],
    ["a child", ["--no-warnings"]],
  ];
  const runWithSetup = (
    options: readonly string[],
    setup: string,
    part: string,
    declaration = "",
  ) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-large-module-"));
    writeFileSync(join(directory, "setup.cjs"), setup);
    writeFileSync(
      join(directory, "part.mjs"),
      `${"// padding\n".repeat(7000)}${part}export const bump = (by) => by + 1;\n`,
    );
    writeFileSync(join(directory, "part.d.mts"), "export const bump: (by: number) => number;\n");
    writeFileSync(
      join(directory, "main.ts"),
      `import { TLA } from "tla";\nimport { bump } from "./part.mjs";\n${declaration}export const run = (step: number): any => bump(1);\nTLA.contract(run, ({ exit }) => exit.ok && exit.value === 2);\n`,
    );
    const result = spawnSync(
      process.execPath,
      [...options, DIST_CLI, "tlapm", "--threads", "1", "main.ts"],
      {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, NODE_OPTIONS: `--require ${join(directory, "setup.cjs")}` },
      },
    );
    rmSync(directory, { recursive: true });
    return result.stdout + result.stderr;
  };
  const TWICE = "const last = 1; const last = 2;\n";
  const MISREAD_TYPE = "type Kept<in in> = 1;\n";

  const PROVED = /All 1 obligation proved/;
  const REFUSED = /part\.mjs:\d+:\d+ SyntaxError: Identifier 'last' has already been declared$/m;

  it.each(
    THREADS.flatMap((thread) =>
      [
        ["prints before the check", 'console.log("loaded");'],
        ["prints as it exits", 'process.on("exit", () => console.log("ended"));'],
        ["fails as it exits", 'process.on("exit", () => { process.exitCode = 1; });'],
      ].map((setup): [string, string, string, string[]] => [
        thread[0],
        setup[0],
        setup[1],
        thread[1],
      ]),
    ),
  )("reads Node's answer from %s where a preloaded module %s", (_thread, _what, setup, options) => {
    expect(runWithSetup(options, setup, "", MISREAD_TYPE)).toMatch(PROVED);
    expect(runWithSetup(options, setup, TWICE, MISREAD_TYPE)).toMatch(REFUSED);
  });

  it.each(THREADS)("prints no warning where %s checks the modules", (_thread, options) => {
    const output = runWithSetup(options, "", "");
    expect(output).toMatch(PROVED);
    expect(output).not.toContain("Warning");
  });

  it.each(
    THREADS.flatMap((thread) => [
      ["proves", thread[0], "", PROVED, thread[1]] as const,
      [
        "refuses",
        thread[0],
        TWICE,
        /part\.mjs:\d+:\d+ SyntaxError: Identifier 'last' has already been declared \(Node couldn't check this file\)/,
        thread[1],
      ] as const,
    ]),
  )(
    "%s a program with a large module that %s checks where Node's parser can't start",
    (_verb, _thread, part, expected, options) => {
      const setup =
        'if (require("node:worker_threads").isMainThread && process.execArgv.includes("--experimental-vm-modules")) process.exit(1);';
      expect(runWithSetup(options, setup, part)).toMatch(expected);
    },
  );
});
