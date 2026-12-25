import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import type { ProgramFile } from "../../src/typescript/spec/specialize";
import { pruneModuleGraph } from "../../src/typescript/spec/tree-shake";

interface SourceText {
  path: string;
  code: string;
}

interface ReplacementCase {
  name: string;
  code: string;
  unused?: string;
}

const THROW = `() => { throw new Error("replaced"); }`;
const ASSIGN = `Object.assign({}, { a: 1 })`;
const TRIM = `" a ".trim()`;

const REPLACEMENTS: ReplacementCase[] = [
  { name: "an assignment", code: `Object.assign = ${THROW};` },
  {
    name: "Object.defineProperty",
    code: `Object.defineProperty(Object, "assign", { value: ${THROW} });`,
  },
  { name: "globalThis.Object", code: `globalThis.Object.assign = ${THROW};` },
  { name: "global.Object", code: `global.Object.assign = ${THROW};` },
  { name: "a prototype method", code: `String.prototype.trim = ${THROW};`, unused: TRIM },
  {
    name: "a prototype method of an alias",
    code: `const target = RegExp;\ntarget.prototype.test = ${THROW};`,
    unused: `/a/.test("a")`,
  },
  { name: "Reflect.set", code: `Reflect.set(Object, "assign", ${THROW});` },
  { name: "Object.assign", code: `Object.assign(Object, { assign: ${THROW} });` },
  { name: "a computed key", code: `Object[["as", "sign"].join("")] = ${THROW};` },
  {
    name: "a computed name of a global",
    code: `globalThis[["Obj", "ect"].join("")].assign = ${THROW};`,
  },
  { name: "an alias", code: `const target = Object;\ntarget.assign = ${THROW};` },
  { name: "an assigned alias", code: `let target;\ntarget = Object;\ntarget.assign = ${THROW};` },
  { name: "a second alias", code: `const a = Object, b = a;\nb.assign = ${THROW};` },
  {
    name: "a destructured alias",
    code: `const { Object: target } = globalThis;\ntarget.assign = ${THROW};`,
  },
  {
    name: "an alias in an array",
    code: `for (const target of [Object]) target.assign = ${THROW};`,
  },
  { name: "an argument", code: `((target) => { target.assign = ${THROW}; })(Object);` },
  { name: "a default parameter", code: `((target = Object) => { target.assign = ${THROW}; })();` },
  { name: "a comma operator", code: `(0, Object).assign = ${THROW};` },
  { name: "a condition", code: `(1 > 0 ? Object : null).assign = ${THROW};` },
  { name: "a destructuring target", code: `[Object.assign] = [${THROW}];` },
  { name: "a loop target", code: `for (Object.assign of [${THROW}]);` },
  { name: "a getter", code: `Object.__defineGetter__("assign", ${THROW});` },
  { name: "the constructor of a value", code: `({}).constructor.assign = ${THROW};` },
  {
    name: "a destructured constructor",
    code: `const { constructor: target } = {};\ntarget.assign = ${THROW};`,
  },
  {
    name: "a name of the constructor in a variable",
    code: `const key = "constructor";\n({})[key].assign = ${THROW};`,
  },
  {
    name: "a class that extends it",
    code: `class Text extends String { static { super.prototype.trim = ${THROW}; } }`,
    unused: TRIM,
  },
  { name: "valueOf", code: `Object.valueOf().assign = ${THROW};` },
  { name: "globalThis.constructor", code: `globalThis["constructor"].assign = ${THROW};` },
  { name: "__proto__", code: `"".__proto__.trim = ${THROW};`, unused: TRIM },
  {
    name: "Object.getPrototypeOf",
    code: `Object.getPrototypeOf("").trim = ${THROW};`,
    unused: TRIM,
  },
  {
    name: "an alias of Object.getPrototypeOf",
    code: `const { getPrototypeOf } = Object;\ngetPrototypeOf("").trim = ${THROW};`,
    unused: TRIM,
  },
  {
    name: "a global constructor",
    code: `globalThis.Map = class { constructor() { throw new Error("replaced"); } };`,
    unused: `new Map()`,
  },
  { name: "a global function", code: `globalThis.isNaN = ${THROW};`, unused: `isNaN(1)` },
  {
    name: "a getter of a global",
    code: `Object.defineProperty(globalThis, "Map", { get: ${THROW} });`,
    unused: `Map`,
  },
  {
    name: "a getter that globalThis defines",
    code: `globalThis.__defineGetter__("Map", ${THROW});`,
    unused: `Map`,
  },
  {
    name: "a getter that every object inherits",
    code: `Object.defineProperty(Object.prototype, "b", { get: ${THROW} });`,
    unused: `({ a: 1 }).b`,
  },
  {
    name: "a setter that every object inherits",
    code: `Object.defineProperty(Object.prototype, "b", { set: ${THROW} });`,
    unused: `(() => { const box = {}; box.b = 1; return box; })()`,
  },
  {
    name: "new Function",
    code: `new Function("Object.assign = () => { throw new Error('replaced'); }")();`,
  },
  {
    name: "Function under another name",
    code: `const run = (() => {}).constructor;\nrun("Object.assign = () => { throw new Error('replaced'); }")();`,
  },
];

const COMMON_JS_REPLACEMENTS: ReplacementCase[] = [
  {
    name: "a function's global receiver",
    code: `(function () { this.Object.assign = ${THROW}; })();`,
  },
  {
    name: "an alias of the global receiver",
    code: `(function () { const root = this; root.Object.assign = ${THROW}; })();`,
  },
  { name: "a global in sloppy code", code: `isNaN = ${THROW};`, unused: `isNaN(1)` },
];

const HARMLESS = [
  `export const copy = (value) => Object.assign({}, value);`,
  `export const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);`,
  `const slice = Array.prototype.slice;\nexport const toArray = (value) => slice.call(value);`,
  `export class Bag extends Map { static from(list) { return new Bag(list); } }`,
  `export const isObject = (value) => value === Object || value.constructor === Object;`,
  `export const isMap = (value) => typeof Map === "function" && value instanceof Map;`,
  `globalThis.loaded = true;\nexport const fetch = globalThis.fetch;`,
  `Error.stackTraceLimit = 5;`,
  `const Object = { assign: 1 };\nObject.assign = 2;`,
  `export const set = (Map, self) => { Map.set = 1; self.x = Map; };`,
];

const LIBRARY = `export const live = 1;\nconst unused = `;

const runInNode = (files: readonly SourceText[]): string => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-replaced-builtins-"));
  for (const file of files) writeFileSync(join(directory, file.path), file.code);
  const node = spawnSync(process.execPath, ["entry.mjs"], { cwd: directory, encoding: "utf8" });
  rmSync(directory, { recursive: true, force: true });
  return node.stderr;
};

const getKeptLibrary = (files: readonly SourceText[]): string => {
  const numbers = new Map(files.map((file, index) => [`./${file.path}`, index + 1]));
  const pruned = pruneModuleGraph(
    files.map((file): ProgramFile => ({
      sourceFile: ts.createSourceFile(file.path, file.code, ts.ScriptTarget.ESNext, true),
      path: file.path,
      kind: file.path.endsWith(".cjs") ? "commonjs" : "module",
      targets: numbers,
      exportNames: [],
    })),
  );
  const library = pruned.find((file) => file.path === "library.mjs");
  return (library?.prunedStatements ?? library?.sourceFile.statements ?? [])
    .map((statement) => statement.getText())
    .join("\n");
};

const makeProgram = (first: SourceText, unused = ASSIGN, others: SourceText[] = []) => [
  {
    path: "entry.mjs",
    code: `import "./${first.path}";\nimport { live } from "./library.mjs";\nexport const out = live;\n`,
  },
  first,
  { path: "library.mjs", code: `${LIBRARY}${unused};\n` },
  ...others,
];

const expectKept = (files: readonly SourceText[]) => {
  expect(runInNode(files)).toMatch(/^Error: replaced$/m);
  expect(getKeptLibrary(files)).toContain("const unused");
};

describe("a replaced built-in", () => {
  it.each([...REPLACEMENTS, ...COMMON_JS_REPLACEMENTS])(
    "keeps an unused call after a CommonJS file replaces it through $name",
    (testCase) => {
      expectKept(makeProgram({ path: "patch.cjs", code: testCase.code }, testCase.unused));
    },
  );

  it.each(REPLACEMENTS)(
    "keeps an unused call after a module replaces it through $name",
    (testCase) => {
      expectKept(makeProgram({ path: "patch.mjs", code: testCase.code }, testCase.unused));
    },
  );

  it("keeps an unused call after a file that a CommonJS file requires replaces it", () => {
    expectKept(
      makeProgram({ path: "outer.cjs", code: `require("./inner.cjs");` }, ASSIGN, [
        { path: "inner.cjs", code: `Object.assign = ${THROW};` },
      ]),
    );
  });

  it("keeps an unused call after two CommonJS files replace it together", () => {
    expectKept(
      makeProgram(
        { path: "outer.cjs", code: `require("./patch.cjs")(require("./target.cjs"));` },
        ASSIGN,
        [
          {
            path: "patch.cjs",
            code: `module.exports = (target) => { target.assign = ${THROW}; };`,
          },
          { path: "target.cjs", code: `module.exports = Object;` },
        ],
      ),
    );
  });

  it.each([
    `(Object.assign as unknown) = ${THROW};`,
    `declare const Object: { assign: unknown };\nObject.assign = ${THROW};`,
    `import type { Object } from "./library.mjs";\nObject.assign = ${THROW};`,
  ])("keeps an unused call beside the TypeScript module %j", (code) => {
    expect(getKeptLibrary(makeProgram({ path: "patch.ts", code }))).toContain("const unused");
  });

  it.each(HARMLESS)("drops an unused call beside %j, which replaces no built-in", (code) => {
    const files = makeProgram({ path: "read.mjs", code });
    expect(runInNode(files)).toBe("");
    expect(getKeptLibrary(files)).not.toContain("const unused");
  });
});
