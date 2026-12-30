import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import type { ProgramFile } from "../../src/typescript/spec/specialize";
import { pruneModuleGraph } from "../../src/typescript/spec/tree-shake";

interface GraphEntry {
  path: string;
  code: string;
  kind?: ProgramFile["kind"];
  targets?: Record<string, number>;
}

interface LinkErrorCase {
  name: string;
  entries: GraphEntry[];
}

interface ExportCase extends LinkErrorCase {
  output: string;
}

const makeGraph = (entries: readonly GraphEntry[]): ProgramFile[] =>
  entries.map((entry) => ({
    sourceFile: ts.createSourceFile(entry.path, entry.code, ts.ScriptTarget.ESNext, true),
    path: entry.path,
    kind: entry.kind ?? "module",
    targets: new Map(Object.entries(entry.targets ?? {})),
    exportNames: [],
  }));

const makeCommonJsGraph = (code: string): ProgramFile[] =>
  makeGraph([
    {
      path: "entry.mjs",
      code: `import "./dep.cjs";\nimport { live } from "./lib.mjs";\nexport const out = live;\n`,
      targets: { "./dep.cjs": 2, "./lib.mjs": 3 },
    },
    { path: "dep.cjs", kind: "commonjs", code },
    {
      path: "lib.mjs",
      code: `export const live = 1;\nexport const dead = () => 2;\nexport const copy = Object.assign({}, { a: 1 });\n`,
    },
  ]);

const keptText = (file: ProgramFile): string =>
  (file.prunedStatements ?? file.sourceFile.statements)
    .map((s) => s.getText(file.sourceFile))
    .join("\n");

const printer = ts.createPrinter();

const runKept = (files: readonly ProgramFile[]): string => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-tree-shake-"));
  for (const file of files) {
    const statements = file.prunedStatements ?? file.sourceFile.statements;
    const code = statements.map((statement) =>
      printer.printNode(ts.EmitHint.Unspecified, statement, file.sourceFile),
    );
    writeFileSync(join(directory, file.path), code.join("\n"));
  }
  const node = spawnSync(process.execPath, ["entry.mjs"], { cwd: directory, encoding: "utf8" });
  rmSync(directory, { recursive: true, force: true });
  return node.stdout + node.stderr;
};

const LOG_FILE = { path: "log.mjs", code: "export const log = [];\n" };

const makeLibraryGraph = (code: string): ProgramFile[] =>
  makeGraph([
    {
      path: "entry.mjs",
      code: `import { log } from "./log.mjs";\nimport { live } from "./lib.mjs";\nconsole.log(live, log);\n`,
      targets: { "./log.mjs": 2, "./lib.mjs": 3 },
    },
    LOG_FILE,
    {
      path: "lib.mjs",
      code: `import { log } from "./log.mjs";\nexport const live = 1;\n${code}\n`,
      targets: { "./log.mjs": 2 },
    },
  ]);

describe("pruneModuleGraph", () => {
  it("prunes dead pure exports, dead pure modules, and keeps owner-attached prototypes", () => {
    const graph = makeGraph([
      {
        path: "entry.js",
        code: `import { used } from "./lib.js";\nexport const result = used(1);\n`,
        targets: { "./lib.js": 2 },
      },
      {
        path: "lib.js",
        code: [
          `import { helper } from "./dead.js";`,
          `function Box(v) { this.v = v; }`,
          `Box.prototype = { get() { return this.v; } };`,
          `function DeadBox(v) { this.v = v; }`,
          `DeadBox.prototype = { get() { return this.v; } };`,
          `export const used = (x) => new Box(x).get();`,
          `export const unused = () => helper() + new DeadBox(2).get();`,
        ].join("\n"),
        targets: { "./dead.js": 3 },
      },
      {
        path: "dead.js",
        code: `export const helper = () => 42;\n`,
      },
    ]);

    const pruned = pruneModuleGraph(graph);
    expect(pruned.map((f) => f.path)).toEqual(["entry.js", "lib.js"]);
    const libText = keptText(pruned[1]);
    expect(libText).toContain("function Box");
    expect(libText).toContain("Box.prototype");
    expect(libText).toContain("export const used");
    expect(libText).not.toContain("DeadBox");
    expect(libText).not.toContain("export const unused");
    expect(libText).not.toContain("./dead.js");
  });

  it.each([
    ["an object pattern", "export const used = ({ pick = other }) => pick();"],
    ["an array pattern", "export function used([pick = other]) { return pick(); }"],
    ["a nested pattern", "export const used = ({ a: { pick = other } = {} }) => pick();"],
    ["a computed key", "export const used = ({ [other()]: pick }) => pick;"],
    ["a method's pattern", "export const used = { run({ pick = other }) { return pick(); } };"],
    [
      "a catch clause",
      "export const used = (value) => { try { throw value; } catch ({ pick = other }) { return pick(); } };",
    ],
  ])("keeps a function that only %s reads", (_name, code) => {
    const pruned = pruneModuleGraph(
      makeGraph([
        {
          path: "entry.js",
          code: `import { used } from "./lib.js";\nexport const result = used;\n`,
          targets: { "./lib.js": 2 },
        },
        {
          path: "lib.js",
          code: `export function other() { return 7; }\nexport function dead() { return 8; }\n${code}\n`,
        },
      ]),
    );
    expect(keptText(pruned[1])).toContain("function other");
    expect(keptText(pruned[1])).not.toContain("function dead");
  });

  it("keeps a namespace import that only a parameter's pattern reads", () => {
    const pruned = pruneModuleGraph(
      makeGraph([
        {
          path: "entry.js",
          code: `import { used } from "./lib.js";\nexport const result = used;\n`,
          targets: { "./lib.js": 2 },
        },
        {
          path: "lib.js",
          code: `import * as Names from "./names.js";\nexport const used = ({ all = Names }) => all.first;\n`,
          targets: { "./names.js": 3 },
        },
        { path: "names.js", code: `export const first = 1;\n` },
      ]),
    );
    expect(keptText(pruned[1])).toContain("import * as Names");
    expect(keptText(pruned[2])).toContain("export const first");
  });

  it("preserves top-level side effects in exact module evaluation order", () => {
    const graph = makeGraph([
      {
        path: "entry.js",
        code: `import { used } from "./a.js";\nexport const out = used;\n`,
        targets: { "./a.js": 2 },
      },
      {
        path: "a.js",
        code: `import { dead } from "./effectful.js";\nexport const used = 1;\nexport const other = dead;\n`,
        targets: { "./effectful.js": 3 },
      },
      {
        path: "effectful.js",
        code: `console.log("side-effect");\nexport const dead = 2;\n`,
      },
    ]);

    const pruned = pruneModuleGraph(graph);
    expect(pruned.map((f) => f.path)).toEqual(["entry.js", "a.js", "effectful.js"]);
    expect(keptText(pruned[2])).toContain(`console.log("side-effect")`);
    expect(keptText(pruned[2])).not.toContain("export const dead");
  });

  it("prunes pure dual(2, fn) calls while preserving throwing dual(0, fn) calls", () => {
    const graph = makeGraph([
      {
        path: "entry.js",
        code: `import { ok } from "./ops.js";\nexport const r = ok;\n`,
        targets: { "./ops.js": 2 },
      },
      {
        path: "ops.js",
        code: [
          `import { dual } from "./fn.js";`,
          `export const ok = 1;`,
          `export const deadPure = dual(2, (a, b) => a + b);`,
          `export const deadThrow = dual(0, (a) => a);`,
        ].join("\n"),
        targets: { "./fn.js": 3 },
      },
      {
        path: "fn.js",
        code: [
          `export const dual = function(arity, body) {`,
          `  switch (arity) {`,
          `    case 0: case 1: throw new RangeError("bad");`,
          `    case 2: return function(a, b) { return arguments.length >= 2 ? body(a, b) : (s) => body(s, a); };`,
          `  }`,
          `  return function() { return body; };`,
          `};`,
        ].join("\n"),
      },
    ]);

    const pruned = pruneModuleGraph(graph);
    const opsText = keptText(pruned[1]);
    expect(opsText).not.toContain("deadPure");
    expect(opsText).toContain("deadThrow");
  });

  it("distinguishes pure vs side-effectful branches in factory calls", () => {
    const graph = makeGraph([
      {
        path: "entry.js",
        code: `import { live } from "./refs.js";\nexport const r = live;\n`,
        targets: { "./refs.js": 2 },
      },
      {
        path: "refs.js",
        code: [
          `const cache = new Set();`,
          `const makeRef = (key, opts) => {`,
          `  const obj = { key };`,
          `  if (opts?.cached) { cache.add(key); }`,
          `  return obj;`,
          `};`,
          `export const live = 1;`,
          `export const deadPureRef = makeRef("a", { defaultValue: 1 });`,
          `export const deadCachedRef = makeRef("b", { defaultValue: 2, cached: true });`,
        ].join("\n"),
      },
    ]);

    const pruned = pruneModuleGraph(graph);
    const text = keptText(pruned[1]);
    expect(text).not.toContain("deadPureRef");
    expect(text).toContain("deadCachedRef");
  });

  it("preserves potential TDZ errors across cyclic module imports", () => {
    const graph = makeGraph([
      {
        path: "entry.js",
        code: `import { a } from "./a.js";\nexport const r = a;\n`,
        targets: { "./a.js": 2 },
      },
      {
        path: "a.js",
        code: `import { b } from "./b.js";\nexport const a = 1;\nexport const tdz = b;\n`,
        targets: { "./b.js": 3 },
      },
      {
        path: "b.js",
        code: `import { a } from "./a.js";\nexport const b = a + 1;\n`,
        targets: { "./a.js": 2 },
      },
    ]);

    const pruned = pruneModuleGraph(graph);
    expect(keptText(pruned[1])).toContain("export const tdz = b");
  });

  it("keeps all exports when a namespace escapes, and narrows when only ns.prop is read", () => {
    const makeNsGraph = (entryCode: string) =>
      makeGraph([
        { path: "entry.js", code: entryCode, targets: { "./ns.js": 2 } },
        { path: "ns.js", code: `export const a = 1;\nexport const b = 2;\n` },
      ]);

    const narrowed = pruneModuleGraph(
      makeNsGraph(`import * as ns from "./ns.js";\nexport const x = ns.a;\n`),
    );
    expect(keptText(narrowed[1])).toContain("export const a = 1");
    expect(keptText(narrowed[1])).not.toContain("export const b = 2");

    const escaped = pruneModuleGraph(
      makeNsGraph(`import * as ns from "./ns.js";\nexport const x = Object.keys(ns);\n`),
    );
    expect(keptText(escaped[1])).toContain("export const a = 1");
    expect(keptText(escaped[1])).toContain("export const b = 2");
  });

  it("bails out on eval, dynamic import(), and non-module entry files", () => {
    const withDynamicImport = makeGraph([
      {
        path: "entry.js",
        code: `export const load = () => import("./a.js");\n`,
        targets: { "./a.js": 2 },
      },
      { path: "a.js", code: `export const dead = 1;\n` },
    ]);
    expect(pruneModuleGraph(withDynamicImport)).toBe(withDynamicImport);

    const scriptEntry = makeGraph([
      {
        path: "entry.js",
        kind: "script",
        code: `import("./a.js");\n`,
        targets: { "./a.js": 2 },
      },
      { path: "a.js", code: `export const dead = 1;\n` },
    ]);
    expect(pruneModuleGraph(scriptEntry)).toBe(scriptEntry);
  });

  it.each([
    { name: "a comment", code: `// Used with eval and import().\n` },
    { name: "a string", code: `exports.text = "with eval import(1)";\n` },
    { name: "a template", code: "exports.text = `with eval import(${1})`;\n" },
    { name: "a regex", code: `exports.pattern = /with eval import\\(/;\n` },
    { name: "a property", code: `exports.list = [1, 2].with(0, 3);\n` },
    { name: "a method", code: `exports.Runner = class { with() { return 2; } };\n` },
  ])("prunes beside a CommonJS file with the words of dynamic code in $name", (testCase) => {
    const pruned = pruneModuleGraph(makeCommonJsGraph(testCase.code));
    expect(pruned.map((file) => file.path)).toEqual(["entry.mjs", "dep.cjs", "lib.mjs"]);
    expect(keptText(pruned[1])).toBe(testCase.code.startsWith("//") ? "" : testCase.code.trim());
    expect(keptText(pruned[2])).toContain("export const live");
    expect(keptText(pruned[2])).not.toContain("export const dead");
  });

  it.each([
    { name: "a with statement", code: `with ({ a: 1 }) { exports.x = a; }\n` },
    { name: "a direct eval", code: `exports.x = eval("1");\n` },
    { name: "an eval with an escape", code: `exports.x = \\u0065val("1"); // with\n` },
    { name: "eval under another name", code: `const run = eval;\nexports.x = run("1");\n` },
    { name: "an indirect eval", code: `exports.x = (0, eval)("1");\n` },
    { name: "globalThis.eval", code: `exports.x = globalThis.eval("1");\n` },
    { name: `globalThis["eval"]`, code: `exports.x = globalThis["eval"]("1");\n` },
    { name: "global.eval", code: `exports.x = global.eval("1");\n` },
    { name: "a destructured eval", code: `const { eval: run } = globalThis;\nrun("1");\n` },
    { name: "import() of a constant", code: `exports.load = () => import("./lib.mjs");\n` },
    { name: "import() of a variable", code: `exports.load = (path) => import(path);\n` },
  ])("prunes nothing beside a CommonJS file with $name", (testCase) => {
    const graph = makeCommonJsGraph(testCase.code);
    expect(pruneModuleGraph(graph)).toBe(graph);
  });

  it("prunes nothing in a program with the file that runs Node's code for import()", () => {
    const graph = [
      ...makeCommonJsGraph(`exports.load = () => import /* note */ ("./lib.mjs");\n`),
      ...makeGraph([
        { path: "node:internal/modules/esm/import", kind: "host", code: "(function () {})\n" },
      ]),
    ];
    expect(pruneModuleGraph(graph)).toBe(graph);
  });

  it("keeps a built-in call beside a CommonJS file with the word that replaces the built-in", () => {
    const code = `// Used with care.\nconst target = Object;\ntarget.assign = () => { throw new Error("patched"); };\n`;
    const graph = makeCommonJsGraph(code);
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-tree-shake-"));
    for (const file of graph) writeFileSync(join(directory, file.path), file.sourceFile.text);
    const node = spawnSync(process.execPath, ["entry.mjs"], { cwd: directory, encoding: "utf8" });
    rmSync(directory, { recursive: true, force: true });
    expect(node.stderr).toMatch(/^Error: patched$/m);

    expect(keptText(pruneModuleGraph(graph)[2])).toContain("export const copy");
  });

  it("disables built-in purity assumptions if any module mutates a watched built-in", () => {
    const graph = makeGraph([
      {
        path: "entry.js",
        code: `import { x } from "./lib.js";\nObject.assign = () => { throw new Error("patched"); };\nexport const out = x;\n`,
        targets: { "./lib.js": 2 },
      },
      {
        path: "lib.js",
        code: `export const x = 1;\nexport const dead = Object.assign({}, { a: 1 });\n`,
      },
    ]);

    const pruned = pruneModuleGraph(graph);
    expect(keptText(pruned[1])).toContain("export const dead");
  });

  it("preserves exports imported by entry file for ES module linking and model entry bindings", () => {
    const graph = makeGraph([
      {
        path: "entry.js",
        code: `import { unusedLink } from "./dep.js";\nimport * as Box from "./box.js";\nexport const out = Box.of(1);\n`,
        targets: { "./dep.js": 2, "./box.js": 3 },
      },
      {
        path: "dep.js",
        code: `export const unusedLink = 1;\nexport const reallyDead = 2;\n`,
      },
      {
        path: "box.js",
        code: `export const of = (v: number) => ({ v });\nexport const run = (b: { v: number }) => b.v;\n`,
      },
    ]);

    const prunedNoEntries = pruneModuleGraph(graph);
    expect(keptText(prunedNoEntries[1])).toContain("export const unusedLink");
    expect(keptText(prunedNoEntries[1])).not.toContain("reallyDead");
    expect(keptText(prunedNoEntries[2])).toContain("export const of");
    expect(keptText(prunedNoEntries[2])).not.toContain("export const run");

    const prunedWithEntries = pruneModuleGraph(graph, ["Box", "run"]);
    expect(keptText(prunedWithEntries[2])).toContain("export const of");
    expect(keptText(prunedWithEntries[2])).toContain("export const run");
  });

  it("allows Object.assign(globalThis, ...) with safe non-builtin plain properties without disabling built-in purity", () => {
    const safeGraph = makeGraph([
      {
        path: "entry.js",
        code: `import { x } from "./lib.js";\nimport { install } from "./polyfill.js";\ninstall();\nexport const out = x;\n`,
        targets: { "./lib.js": 2, "./polyfill.js": 3 },
      },
      {
        path: "lib.js",
        code: `export const x = 1;\nexport const dead = Object.assign({}, { a: 1 });\n`,
      },
      {
        path: "polyfill.js",
        code: `export const install = () => { Object.assign(globalThis, { setImmediate() {}, clearImmediate() {} }); };\n`,
      },
    ]);
    const prunedSafe = pruneModuleGraph(safeGraph);
    expect(keptText(prunedSafe[1])).not.toContain("export const dead");

    const unsafeBuiltinGraph = makeGraph([
      {
        path: "entry.js",
        code: `import { x } from "./lib.js";\nimport { install } from "./polyfill.js";\ninstall();\nexport const out = x;\n`,
        targets: { "./lib.js": 2, "./polyfill.js": 3 },
      },
      {
        path: "lib.js",
        code: `export const x = 1;\nexport const dead = Object.assign({}, { a: 1 });\n`,
      },
      {
        path: "polyfill.js",
        code: `export const install = () => { Object.assign(globalThis, { Promise: class Fake {} }); };\n`,
      },
    ]);
    const prunedUnsafeBuiltin = pruneModuleGraph(unsafeBuiltinGraph);
    expect(keptText(prunedUnsafeBuiltin[1])).toContain("export const dead");

    const unsafeSpreadGraph = makeGraph([
      {
        path: "entry.js",
        code: `import { x } from "./lib.js";\nimport { install } from "./polyfill.js";\ninstall({ Promise: 1 });\nexport const out = x;\n`,
        targets: { "./lib.js": 2, "./polyfill.js": 3 },
      },
      {
        path: "lib.js",
        code: `export const x = 1;\nexport const dead = Object.assign({}, { a: 1 });\n`,
      },
      {
        path: "polyfill.js",
        code: `export const install = (extra: Record<string, unknown>) => { Object.assign(globalThis, { ...extra }); };\n`,
      },
    ]);
    const prunedUnsafeSpread = pruneModuleGraph(unsafeSpreadGraph);
    expect(keptText(prunedUnsafeSpread[1])).toContain("export const dead");
  });

  it("treats ArrayBuffer/DataView, Object.getOwnPropertyDescriptor, and globalThis built-in reads as pure", () => {
    const graph = makeGraph([
      {
        path: "entry.js",
        code: `import { live } from "./lib.js";\nexport const out = live;\n`,
        targets: { "./lib.js": 2 },
      },
      {
        path: "lib.js",
        code: `export const live = 1;
const view = new DataView(new ArrayBuffer(8));
const sym = globalThis.Symbol;
const desc = Object.getOwnPropertyDescriptor(Object.prototype, "toString");
export const dead = [view, sym, desc];
`,
      },
    ]);
    const pruned = pruneModuleGraph(graph);
    expect(keptText(pruned[1])).not.toContain("export const dead");
    expect(keptText(pruned[1])).not.toContain("new ArrayBuffer");
    expect(keptText(pruned[1])).not.toContain("getOwnPropertyDescriptor");

    // Non-ArrayBuffer DataView throws TypeError and must NOT be pruned.
    const throwingGraph = makeGraph([
      {
        path: "entry.js",
        code: `import { live } from "./lib.js";\nexport const out = live;\n`,
        targets: { "./lib.js": 2 },
      },
      {
        path: "lib.js",
        code: `export const live = 1;\nconst bad = new DataView({} as unknown as ArrayBuffer);\nexport const dead = bad;\n`,
      },
    ]);
    const prunedThrowing = pruneModuleGraph(throwingGraph);
    expect(keptText(prunedThrowing[1])).toContain("new DataView");
  });

  it.each<LinkErrorCase>([
    {
      name: "an export of a name its module lacks",
      entries: [
        {
          path: "entry.mjs",
          code: `import * as ns from "./faulty.mjs";\nthrow "evaluated";\n`,
          targets: { "./faulty.mjs": 2 },
        },
        {
          path: "faulty.mjs",
          code: `export { x } from "./empty.mjs";\n`,
          targets: { "./empty.mjs": 3 },
        },
        { path: "empty.mjs", code: `;\n` },
      ],
    },
    {
      name: "an import of a name its own module lacks",
      entries: [
        {
          path: "entry.mjs",
          code: `import "./self.mjs";\nthrow "evaluated";\n`,
          targets: { "./self.mjs": 2 },
        },
        {
          path: "self.mjs",
          code: `import { nonExistent } from "./self.mjs";\n`,
          targets: { "./self.mjs": 2 },
        },
      ],
    },
    {
      name: "an import of a name two star exports provide",
      entries: [
        {
          path: "entry.mjs",
          code: `import "./lib.mjs";\nthrow "evaluated";\n`,
          targets: { "./lib.mjs": 2 },
        },
        {
          path: "lib.mjs",
          code: `import { x } from "./both.mjs";\n`,
          targets: { "./both.mjs": 3 },
        },
        {
          path: "both.mjs",
          code: `export * from "./a.mjs";\nexport * from "./b.mjs";\n`,
          targets: { "./a.mjs": 4, "./b.mjs": 5 },
        },
        { path: "a.mjs", code: `export const x = 1;\n` },
        { path: "b.mjs", code: `export const x = 2;\n` },
      ],
    },
  ])("keeps $name, whose link error Node throws", (testCase) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-tree-shake-"));
    for (const entry of testCase.entries) writeFileSync(join(directory, entry.path), entry.code);
    const node = spawnSync(process.execPath, ["entry.mjs"], { cwd: directory, encoding: "utf8" });
    rmSync(directory, { recursive: true, force: true });
    expect(node.stderr).toMatch(/^SyntaxError: /m);

    const graph = makeGraph(testCase.entries);
    expect(pruneModuleGraph(graph).map(keptText)).toEqual(graph.map(keptText));
  });

  it.each<ExportCase>([
    {
      name: "a branch on an export that shares its name with a local variable",
      entries: [
        {
          path: "entry.mjs",
          code: `import { log } from "./log.mjs";\nimport { live } from "./lib.mjs";\nconsole.log(live, log);\n`,
          targets: { "./log.mjs": 2, "./lib.mjs": 3 },
        },
        LOG_FILE,
        {
          path: "lib.mjs",
          code: `import { log } from "./log.mjs";\nimport { flag } from "./flag.mjs";\nexport const live = 1;\nconst value = flag ? log.push("kept") : 0;\n`,
          targets: { "./log.mjs": 2, "./flag.mjs": 4 },
        },
        {
          path: "flag.mjs",
          code: `const flag = false;\nconst other = true;\nconst value = flag ? 1 : 2;\nexport { other as flag };\n`,
        },
      ],
      output: `1 [ 'kept' ]\n`,
    },
    {
      name: "a branch on a namespace's export that shares its name with a local variable",
      entries: [
        {
          path: "entry.mjs",
          code: `import { log } from "./log.mjs";\nimport { live } from "./lib.mjs";\nconsole.log(live, log);\n`,
          targets: { "./log.mjs": 2, "./lib.mjs": 3 },
        },
        LOG_FILE,
        {
          path: "lib.mjs",
          code: `import { log } from "./log.mjs";\nimport * as flags from "./flag.mjs";\nexport const live = 1;\nconst value = flags.flag ? log.push("kept") : 0;\n`,
          targets: { "./log.mjs": 2, "./flag.mjs": 4 },
        },
        {
          path: "flag.mjs",
          code: `const flag = false;\nconst other = true;\nconst value = flag ? 1 : 2;\nexport { other as flag };\n`,
        },
      ],
      output: `1 [ 'kept' ]\n`,
    },
    {
      name: "a branch on a name that two star exports provide",
      entries: [
        {
          path: "entry.mjs",
          code: `import { log } from "./log.mjs";\nimport { live } from "./lib.mjs";\nconsole.log(live, log);\n`,
          targets: { "./log.mjs": 2, "./lib.mjs": 3 },
        },
        LOG_FILE,
        {
          path: "lib.mjs",
          code: `import { log } from "./log.mjs";\nimport * as flags from "./flags.mjs";\nexport const live = 1;\nconst value = flags.flag ? 0 : log.push("kept");\n`,
          targets: { "./log.mjs": 2, "./flags.mjs": 4 },
        },
        {
          path: "flags.mjs",
          code: `export * from "./on.mjs";\nexport * from "./off.mjs";\n`,
          targets: { "./on.mjs": 5, "./off.mjs": 6 },
        },
        { path: "on.mjs", code: `export const flag = true;\n` },
        { path: "off.mjs", code: `export const flag = false;\n` },
      ],
      output: `1 [ 'kept' ]\n`,
    },
    {
      name: "an export behind a cycle of star exports",
      entries: [
        {
          path: "entry.mjs",
          code: `import { x } from "./first.mjs";\nimport { x as y } from "./second.mjs";\nconsole.log(x, y);\n`,
          targets: { "./first.mjs": 2, "./second.mjs": 3 },
        },
        { path: "first.mjs", code: `export * from "./a.mjs";\n`, targets: { "./a.mjs": 4 } },
        { path: "second.mjs", code: `export * from "./b.mjs";\n`, targets: { "./b.mjs": 5 } },
        {
          path: "a.mjs",
          code: `export * from "./b.mjs";\nexport * from "./c.mjs";\n`,
          targets: { "./b.mjs": 5, "./c.mjs": 6 },
        },
        { path: "b.mjs", code: `export * from "./a.mjs";\n`, targets: { "./a.mjs": 4 } },
        { path: "c.mjs", code: `export const x = 1;\n` },
      ],
      output: "1 1\n",
    },
    {
      name: "the order of the side effects of an import cycle",
      entries: [
        {
          path: "entry.mjs",
          code: `import { live } from "./lib.mjs";\nimport { log } from "./log.mjs";\nconsole.log(live, log);\n`,
          targets: { "./lib.mjs": 2, "./log.mjs": 6 },
        },
        {
          path: "lib.mjs",
          code: `import "./cycle.mjs";\nimport "./y.mjs";\nimport "./x.mjs";\nexport const live = 1;\n`,
          targets: { "./cycle.mjs": 3, "./y.mjs": 5, "./x.mjs": 4 },
        },
        {
          path: "cycle.mjs",
          code: `import "./x.mjs";\nimport "./y.mjs";\nexport const dead = 1;\n`,
          targets: { "./x.mjs": 4, "./y.mjs": 5 },
        },
        {
          path: "x.mjs",
          code: `import "./cycle.mjs";\nimport { log } from "./log.mjs";\nlog.push("x");\n`,
          targets: { "./cycle.mjs": 3, "./log.mjs": 6 },
        },
        {
          path: "y.mjs",
          code: `import "./cycle.mjs";\nimport { log } from "./log.mjs";\nlog.push("y");\n`,
          targets: { "./cycle.mjs": 3, "./log.mjs": 6 },
        },
        LOG_FILE,
      ],
      output: `1 [ 'x', 'y' ]\n`,
    },
  ])("keeps $name", (testCase) => {
    const graph = makeGraph(testCase.entries);
    expect(runKept(graph)).toBe(testCase.output);
    expect(runKept(pruneModuleGraph(graph))).toBe(testCase.output);
  });

  it.each([
    ["an assignment", `function run() {}\nrun = () => log.push("kept");\nconst value = run();`],
    [
      "an array pattern",
      `function run() {}\n[run] = [() => log.push("kept")];\nconst value = run();`,
    ],
    [
      "an object pattern",
      `function run() {}\n({ run = 0 } = { run: () => log.push("kept") });\nconst value = run();`,
    ],
    ["a loop", `function run() {}\nfor (run of [() => log.push("kept")]);\nconst value = run();`],
    [
      "an assignment to a class",
      `class Item {}\nItem = class { constructor() { log.push("kept"); } };\nconst value = new Item();`,
    ],
  ])("keeps a call of a function that %s replaces", (_name, code) => {
    const graph = makeLibraryGraph(code);
    expect(runKept(graph)).toBe("1 [ 'kept' ]\n");
    expect(runKept(pruneModuleGraph(graph))).toBe("1 [ 'kept' ]\n");
  });

  it.each([
    [
      "typeof of a string",
      `const value = typeof "A".toLowerCase() === "string" ? log.push("kept") : 0;`,
    ],
    [
      "typeof of a number",
      `const value = typeof "A".charCodeAt("A".indexOf("A")) === "number" ? log.push("kept") : 0;`,
    ],
    [
      "a switch on a number",
      `const value = Array.from({ length: 2 }, (_item, index) => { switch (index) { case 1: log.push("kept"); } return 0; });`,
    ],
    [
      "a switch on a string",
      `const value = Array.from("ab", (letter) => { switch (letter) { case "b": log.push("kept"); } return 0; });`,
    ],
    [
      "Number.isInteger",
      `const value = Array.from({ length: 1 }, (_item, index) => Number.isInteger(index) ? log.push("kept") : 0);`,
    ],
    [
      "Number.isSafeInteger",
      `const value = Array.from({ length: 1 }, (_item, index) => Number.isSafeInteger(index) ? log.push("kept") : 0);`,
    ],
    [
      "Number.isFinite",
      `const value = Array.from({ length: 1 }, (_item, index) => Number.isFinite(index) ? log.push("kept") : 0);`,
    ],
    [
      "Number.isNaN",
      `const value = Array.from({ length: 1 }, () => Number.isNaN("".charCodeAt("".indexOf("A"))) ? log.push("kept") : 0);`,
    ],
  ])("keeps a side effect behind %s that is known only by its type", (_name, code) => {
    const graph = makeLibraryGraph(code);
    expect(runKept(graph)).toBe("1 [ 'kept' ]\n");
    expect(runKept(pruneModuleGraph(graph))).toBe("1 [ 'kept' ]\n");
  });
});
