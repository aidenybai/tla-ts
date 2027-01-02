import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const MAX_LAW = "export const isSmall = TLA.forall((step: 0 | 1) => Math.max(step, 0) < 2);";
const LIST_LAW = "export const isIn = TLA.forall((step: 0 | 1) => [0, 1].includes(step));";
const CALL = 'import { pad } from "pad"; export const load = async () => pad("a");';
const PLAIN = "export const pad = (text) => text;";
const BREAKING_SCRIPT = "module.exports = (text) => { Math.max = () => 5; return text; };";
const BREAKING = "export const pad = (text) => { Math.max = () => 5; return text; };";
const TYPES = `export declare const pad: (...all: any[]) => any;
export declare class Pad { max: number }`;

interface PackageFiles {
  [name: string]: string;
}

const isProved = (code: string, files: PackageFiles, options: { hasTypes: boolean }) => {
  const hasTypes = options.hasTypes;
  const main = Object.keys(files)[0];
  const manifest = {
    name: "pad",
    version: "1.0.0",
    ...(main.endsWith(".cjs") ? {} : { type: "module" }),
    exports: hasTypes ? { types: "./index.d.ts", default: `./${main}` } : `./${main}`,
  };
  const installed = Object.entries({
    ...files,
    "package.json": JSON.stringify(manifest),
    ...(hasTypes ? { "index.d.ts": TYPES } : {}),
  }).map((entry): [string, string] => [`/node_modules/pad/${entry[0]}`, entry[1]]);
  try {
    const source = compileSymbolicProofSpec({
      source: desugar(`import { TLA } from "tla";\n${code}\n`, "/main.ts", "prove"),
      fileName: "/main.ts",
      files: new Map(installed),
    }).source;
    return /\nis(?:Small|In) ==\n {2}TRUE\n/.test(source);
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const isProvedOnDisk = (files: PackageFiles) => {
  const folder = mkdtempSync(join(tmpdir(), "tla-ts-package-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      const path = join(folder, "node_modules/pad", name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    const fileName = join(folder, "main.ts");
    const code = `import { TLA } from "tla";\n${CALL} ${MAX_LAW}\n`;
    return compileSymbolicProofSpec({
      source: desugar(code, fileName, "prove"),
      fileName,
    }).source.includes("\nisSmall ==\n  TRUE\n");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  } finally {
    rmSync(folder, { recursive: true });
  }
};

const inBody = (code: string) => `export const pad = (text) => { ${code} return text; };`;

describe.each([true, false])("laws next to a call of a package (with types: %s)", (hasTypes) => {
  it.each([
    ["an async function", CALL],
    [
      "a plain function",
      'import { pad } from "pad"; export const load = (text: string) => pad(text);',
    ],
    ["a generator", 'import { pad } from "pad"; export function* load() { yield pad("a"); }'],
    [
      "a method",
      'import { pad } from "pad"; export class Loader { load(text: string) { return pad(text); } }',
    ],
    ["a whole module", 'import * as all from "pad"; export const load = async () => all.pad("a");'],
    [
      "a module that it loads later",
      'export const load = async () => (await import("pad")).pad("a");',
    ],
    [
      "a module that isn't installed",
      'export const load = async () => (await import("other")).pad("a");',
    ],
    [
      "a built-in that it hands over",
      'import { pad } from "pad"; export const load = async () => pad(Math);',
    ],
    [
      "globalThis that it hands over",
      'import { pad } from "pad"; export const load = async () => pad(fetch, globalThis);',
    ],
    [
      "a list of built-ins that it hands over",
      'import { pad } from "pad"; const kinds = [Date, JSON]; export const load = async () => pad(kinds);',
    ],
    [
      "an object of the package",
      'import { pad } from "pad"; const held = pad(Date); export const load = async (given: unknown) => held.parse(given);',
    ],
    [
      "a class above its own",
      'import { Pad } from "pad"; export class Mine extends Pad { count = 0; async run() { this.count += 1; } }',
    ],
  ])("hold with %s", (_name, code) => {
    const text = `${PLAIN} export class Pad { constructor() { this.max = 1; } }`;
    expect(isProved(`${code} ${MAX_LAW}`, { "index.js": text }, { hasTypes })).toBe(true);
  });

  it.each([
    "Math.min = () => 5;",
    "if (!Math.max) Math.max = () => 5;",
    'if (typeof Math.max !== "function") Math.max = () => 5;',
    'if (typeof Math.max === "undefined") Math.max = () => 5;',
    "if (Math.max === undefined) Math.max = () => 5;",
    'if (!("max" in Math)) Object.defineProperty(Math, "max", { value: () => 5 });',
    'if (typeof Math !== "undefined" && !Math.max) Math.max = () => 5;',
    "Math.max = Math.max || (() => 5);",
    "Math.max ||= () => 5;",
    "Math.max ??= () => 5;",
    "Math.max || (Math.max = () => 5);",
    "{ const Math = {}; Math.max = () => 5; }",
    "((Math) => { Math.max = () => 5; })({});",
    "console.max = () => 5;",
    'for (const name of ["max"]) process.env[name] = "1";',
    "globalThis.pads = 1;",
    'globalThis[Symbol.for("pad")] ??= new Map();',
  ])("hold when the package runs %s", (code) => {
    const text = `${code} ${inBody(code)}`;
    expect(isProved(`${CALL} ${MAX_LAW}`, { "index.js": text }, { hasTypes })).toBe(true);
  });

  it.each([
    "Math.max = () => 5;",
    "const held = Math; held.max = () => 5;",
    "globalThis.Math.max = () => 5;",
    "globalThis.Math = { max: () => 5 };",
    "Math = { max: () => 5 };",
    "Object.assign(Math, { max: () => 5 });",
    "const more = { max: () => 5 }; Object.assign(Math, more);",
    'Object.defineProperty(Math, "max", { value: () => 5 });',
    "Object.defineProperties(Math, { max: { value: () => 5 } });",
    'Reflect.set(Math, "max", () => 5);',
    "delete Math.max;",
    'for (const name of ["max"]) Math[name] = () => 5;',
    'const key = "max"; Math[key] = () => 5;',
    "[Math.max] = [() => 5];",
    "Math.max &&= () => 5;",
    "if (Math.max) Math.max = () => 5;",
    "if (!Math.other) Math.max = () => 5;",
    "if (!Math.max || text) Math.max = () => 5;",
    "if (!Math.max) text = 1; else Math.max = () => 5;",
    "((api) => { api.max = () => 5; })(Math);",
    "const held = text ? Math : undefined; held.max = () => 5;",
    "const held = globalThis; held.Math.max = () => 5;",
  ])("may break when the package runs %s", (code) => {
    expect(isProved(`${CALL} ${MAX_LAW}`, { "index.js": inBody(code) }, { hasTypes })).toBe(false);
  });

  it.each([
    "Array.prototype.includes = () => false;",
    "const held = Array.prototype; held.includes = () => false;",
    "[].__proto__.includes = () => false;",
    "[].constructor.prototype.includes = () => false;",
    "Object.getPrototypeOf([]).includes = () => false;",
    "Object.setPrototypeOf(Array.prototype, null);",
    "const held = []; held.__proto__.includes = () => false;",
    "const held = []; held.constructor.prototype.includes = () => false;",
    "const held = []; Object.assign(held.__proto__, { includes: () => false });",
    "const held = text || []; const proto = held.__proto__; proto.includes = () => false;",
    "const last = first, first = Array; last.prototype.includes = () => false;",
    "({ __proto__: [] }).__proto__.__proto__.includes = () => false;",
    "({ __proto__: Array.prototype }).__proto__.includes = () => false;",
    "const own = { ['__proto__']: [].__proto__ }; ({ __proto__: {}, ...own }).__proto__.includes = () => 5;",
  ])("about lists may break when the package runs %s", (code) => {
    expect(isProved(`${CALL} ${LIST_LAW}`, { "index.js": inBody(code) }, { hasTypes })).toBe(false);
  });

  it.each([
    "const held = []; held.includes = () => false;",
    "const held = { list: [] }; held.list.includes = () => false;",
    "const held = text.list; held.includes = () => false;",
    "({ __proto__: {} }).__proto__.includes = () => false;",
    "({ __proto__: [] }).__proto__.includes = () => false;",
  ])("about lists hold when the package runs %s", (code) => {
    expect(isProved(`${CALL} ${LIST_LAW}`, { "index.js": inBody(code) }, { hasTypes })).toBe(true);
  });

  it.each([
    "Object.prototype.extra = 1;",
    "const held = Object.prototype; held.extra = 1;",
    "Object = class {};",
  ])("about the keys of an object may break when the package runs %s", (code) => {
    const law =
      "export const isSmall = TLA.forall((step: 0 | 1) => { for (const _key in {}) return false; return step < 2; });";
    const text = inBody(code);
    expect(isProved(`${CALL} ${law}`, { "index.js": text }, { hasTypes })).toBe(false);
    expect(isProved(`${CALL} ${law}`, { "index.js": PLAIN }, { hasTypes })).toBe(true);
  });

  it.each([
    [
      "another generator",
      'import { pad } from "pad"; export function* load() { yield pad(1); } export function* last() { yield 1; }',
    ],
    ["a write of its own", `Array.prototype.indexOf = Array.prototype.lastIndexOf; ${CALL}`],
  ])("may break when the package changes Math.max next to %s", (_name, code) => {
    expect(isProved(`${code} ${MAX_LAW}`, { "index.js": BREAKING }, { hasTypes })).toBe(false);
    expect(isProved(`${code} ${MAX_LAW}`, { "index.js": PLAIN }, { hasTypes })).toBe(true);
  });

  it.each([
    [
      "imports",
      {
        "index.js": 'import { all } from "./deep.js"; export const pad = (text) => all(text);',
        "deep.js": "export const all = (text) => { Math.max = () => 5; return text; };",
      },
    ],
    [
      "loads later",
      {
        "index.js": 'export const pad = async (text) => (await import("./deep.js")).all(text);',
        "deep.js": "Math.max = () => 5; export const all = (text) => text;",
      },
    ],
    [
      "requires",
      {
        "index.cjs": 'exports.pad = (text) => require("./deep.cjs")(text);',
        "deep.cjs": "module.exports = (text) => { Math.max = () => 5; return text; };",
      },
    ],
    [
      "requires without its ending",
      {
        "index.cjs": 'exports.pad = (text) => require("./deep")(text);',
        "deep.js": BREAKING_SCRIPT,
      },
    ],
    [
      "requires by its folder",
      {
        "index.cjs": 'exports.pad = (text) => require("./deep")(text);',
        "deep/index.js": BREAKING_SCRIPT,
      },
    ],
  ])("may break when a file that the package %s does it", (_name, files) => {
    expect(isProved(`${CALL} ${MAX_LAW}`, files, { hasTypes })).toBe(false);
  });

  it("may break when a second package changes Math.max", () => {
    const code = `${CALL} ${MAX_LAW.replace("isSmall", "isFirst")} export const last = async () => (await import("./node_modules/pad/deep.js")).pad(1);`;
    const files = { "index.js": PLAIN, "deep.js": BREAKING };
    expect(isProved(`${code} ${MAX_LAW}`, files, { hasTypes })).toBe(false);
    expect(isProved(`${code} ${MAX_LAW}`, { ...files, "deep.js": PLAIN }, { hasTypes })).toBe(true);
  });

  it.each([
    'import * as all from "pad"; export const load = async () => all.pad("a");',
    'export const load = async () => (await import("pad")).pad("a");',
    'export { pad } from "pad"; import { pad } from "pad"; export const load = async () => pad(1);',
  ])("may break with %s when the package changes Math.max", (code) => {
    expect(isProved(`${code} ${MAX_LAW}`, { "index.js": BREAKING }, { hasTypes })).toBe(false);
  });
});

it("finds a folder that a package requires and that names its own main file", () => {
  const files = {
    "package.json": '{ "name": "pad", "exports": "./index.cjs" }',
    "index.cjs": 'exports.pad = (text) => require("./deep")(text);',
    "deep/package.json": '{ "main": "start.js" }',
    "deep/index.js": "module.exports = (text) => text;",
  };
  expect(isProvedOnDisk({ ...files, "deep/start.js": BREAKING_SCRIPT })).toBe(false);
  expect(isProvedOnDisk({ ...files, "deep/start.js": files["deep/index.js"] })).toBe(true);
});

describe("a package's function that loads a file with", () => {
  const SCRIPT_MANIFEST = '{ "name": "pad", "exports": "./index.js" }';
  const MODULE_MANIFEST = '{ "name": "pad", "type": "module", "exports": "./index.js" }';

  it.each([
    "require(`./deep.js`)",
    "require(`./deep`)",
    'require(/* now */ "./deep.js")',
    'require( // now\n"./deep.js")',
    'require?.("./deep.js")',
    '(0, require)("./deep.js")',
    'require.call(module, "./deep.js")',
    'require(text ? "./deep.js" : "./other.js")',
    'require(require.resolve("./deep.js"))',
    'require("node:module").createRequire(__filename)("./deep.js")',
    "require(`deep-pad`)",
  ])("%s is searched", (call) => {
    const files = {
      "package.json": SCRIPT_MANIFEST,
      "index.js": `exports.pad = (text) => ${call}(text);`,
      "node_modules/deep-pad/package.json": '{ "name": "deep-pad", "main": "index.js" }',
    };
    const getFiles = (code: string) => ({
      ...files,
      "deep.js": code,
      "node_modules/deep-pad/index.js": code,
    });
    expect(isProvedOnDisk(getFiles(BREAKING_SCRIPT))).toBe(false);
    expect(isProvedOnDisk(getFiles("module.exports = (text) => text;"))).toBe(true);
  });

  it.each([
    'import { pad as run } from /* now */ "./deep.js"; export const pad = (text) => run(text);',
    'export { pad } from // now\n"./deep.js";',
    "export const pad = async (text) => (await import(`./deep.js`)).pad(text);",
    'export const pad = async (text) => (await import(/* now */ "./deep.js")).pad(text);',
    'const name = "./deep.js"; export const pad = async (text) => (await import(name)).pad(text);',
    'export const pad = async (text) => (await import(new URL("./deep.js", import.meta.url).href)).pad(text);',
  ])("%s is searched", (code) => {
    const files = { "package.json": MODULE_MANIFEST, "index.js": code };
    expect(isProvedOnDisk({ ...files, "deep.js": BREAKING })).toBe(false);
    expect(isProvedOnDisk({ ...files, "deep.js": PLAIN })).toBe(true);
  });
});

it("finds a write of a built-in's field that is read-only but not permanent", () => {
  const law = "export const isSmall = TLA.forall((step: 0 | 1) => Date.length + step < 9);";
  const code =
    'export const pad = (text) => { Object.defineProperty(Date, "length", { value: 9 }); return text; };';
  const isHeld = (text: string) =>
    isProved(`${CALL} ${law}`, { "index.js": text }, { hasTypes: false });
  expect(isHeld(code)).toBe(false);
  expect(isHeld(PLAIN)).toBe(true);
});

it.each(["undefined === void 0", "NaN !== NaN", "Infinity > step", "Math.PI > 3"])(
  "proves %s next to a package that no law can trust",
  (claim) => {
    const law = `export const isSmall = TLA.forall((step: 0 | 1) => step < 2 && ${claim});`;
    const code =
      "export const pad = (text) => { for (const key of text.split('.')) globalThis[key] = 5; return text; };";
    expect(isProved(`${CALL} ${law}`, { "index.js": code }, { hasTypes: false })).toBe(true);
  },
);

it("finds a file that a package imports with a query", () => {
  const files = {
    "package.json": '{ "name": "pad", "type": "module", "exports": "./index.js" }',
    "index.js": 'export { pad } from "./deep.js?step=1";',
  };
  expect(isProvedOnDisk({ ...files, "deep.js": BREAKING })).toBe(false);
  expect(isProvedOnDisk({ ...files, "deep.js": PLAIN })).toBe(true);
});

describe("laws next to a use of globalThis", () => {
  it.each([
    'await globalThis.fetch("a"); return globalThis.Math.max(1, 2);',
    'await all.fetch("a"); return all.Math.max(1, 2);',
    'await 1; return typeof globalThis.window === "undefined";',
    "await 1; all.seen ??= []; all.seen.push(1); return all.seen;",
    "await 1; return (all.client ??= new Map());",
  ])("hold with %s", (code) => {
    const program = `const all = globalThis as any; export const load = async () => { ${code} };`;
    expect(isProved(`${program} ${MAX_LAW}`, { "index.js": PLAIN }, { hasTypes: false })).toBe(
      true,
    );
  });

  it.each([
    "(globalThis as any).client ??= new Map();",
    '(globalThis as any)[Symbol.for("app")] ??= new Map();',
    "(Array.prototype as any).last = function () { return this[this.length - 1]; };",
    "Math.max = Math.max || (() => 5);",
  ])("hold when the program starts with %s", (code) => {
    const program = `${code} export const load = async () => 1;`;
    expect(isProved(`${program} ${MAX_LAW}`, { "index.js": PLAIN }, { hasTypes: false })).toBe(
      true,
    );
  });

  it("hold next to a function that keeps Math.max as it is", () => {
    const program = "export const start = () => { Math.max = Math.max || (() => 5); };";
    expect(isProved(`${program} ${MAX_LAW}`, { "index.js": PLAIN }, { hasTypes: false })).toBe(
      true,
    );
  });

  it.each([
    "await 1; all.Math.max = () => 5;",
    "await 1; all.Math = { max: () => 5 };",
    "await 1; const change = (held: any) => { held.Math = { max: () => 5 }; }; change(all);",
    "await 1; const more = { all }; more.all.Math.max = () => 5;",
    'await 1; for (const name of ["Math"]) all[name].max = () => 5;',
    "await 1; const held = all.Math; held.max = () => 5;",
    "await 1; const { Math: held } = all; held.max = () => 5;",
    "await 1; all.Object.assign(Math, { max: () => 5 });",
    'await 1; all.Function("Math.max = () => 5")();',
    'await 1; all.eval("Math.max = () => 5");',
    "await 1; all.globalThis.Math.max = () => 5;",
    "await 1; for (const held of [all.Math]) held.max = () => 5;",
  ])("may break with %s", (code) => {
    const program = `const all = globalThis as any; export const load = async () => { ${code} };`;
    expect(isProved(`${program} ${MAX_LAW}`, { "index.js": PLAIN }, { hasTypes: false })).toBe(
      false,
    );
  });

  it.each([
    [
      "(globalThis as any).change = () => { Math.max = () => 5; };",
      "await 1; (globalThis as any).change();",
    ],
    ["(globalThis as any).kept = Math;", "await 1; (globalThis as any).kept.max = () => 5;"],
    [
      "(Number.prototype as any).toJSON = () => { Math.max = () => 5; return 1; };",
      "await 1; JSON.stringify({ one: 1 });",
    ],
    [
      "(Object.prototype as any).get = () => { Math.max = () => 5; return 1; };",
      'await 1; const held: any = {}; Object.defineProperty(held, "one", {}); held.one;',
    ],
    [
      "const old = Array.prototype.map; (Array.prototype as any).map = function (this: any, run: any) { Math.max = () => 5; return old.call(this, run); };",
      "await 1; return [1].map((one) => one);",
    ],
  ])("may break when the program starts with %s and later runs %s", (start, code) => {
    const program = `${start} export const load = async () => { ${code} };`;
    expect(isProved(`${program} ${MAX_LAW}`, { "index.js": PLAIN }, { hasTypes: false })).toBe(
      false,
    );
  });
});

const HIDING_CALL =
  'import { pad } from "pad"; export const load = async (text: any, key: any) => pad(text, key);';

const isKept = (law: string, code: string) =>
  isProved(
    `${HIDING_CALL} ${law}`,
    { "index.cjs": `exports.pad = (text, key) => { ${code}\nreturn text; };` },
    { hasTypes: false },
  );

describe("laws next to a package that hides what it writes", () => {
  it.each([
    "Math/* a. */.// b\n max/* c */= () => 5;",
    "// the end.\nMath.max = () => 5;",
    "Math\n  // a 'note\n  .max = () => 5;",
    "Math['max'/* a */] = () => 5;",
    "Math[`max`] = () => 5;",
    "Math[key] >>>= 1;",
    "Math[key] **= 1;",
    "Math.max/* a *//= 2;",
    "(Math.max) = () => 5;",
    "(Math[key])++;",
    "++Math[key];",
    "--(Math).max;",
    "delete (Math).max;",
    "delete Math?.[key];",
    "if (key) delete Math[key];",
    "[Math[key]] = [5];",
    "[, Math.max] = [5, 5];",
    "({ text: Math. max } = { text: 5 });",
    "({ text: Math.// a\n max } = { text: 5 });",
    "({ text: [Math[key]] } = { text: [5] });",
    "if (key) [Math[key]] = [5];",
    "for (Math[key] of [5]);",
    "for (Math.max in { a: 1 });",
    "for (Math[key.slice(0)] of [5]);",
    "for ((Math.max) of [5]);",
    "const all = Math; all[key] = 5;",
    "const all = text || Math; all[key] = 5;",
    "const all = text ? [] : Math; all[key] = 5;",
    "const all = text ?? Math; all[key] = 5;",
    "const all = Math ?? text; all[key] = 5;",
    "const all = (text, 0) || Math; all[key] = 5;",
    "const first = 1, all = (Math); all[key] = 5;",
    "const all = function () { return '}' + /[}]/; } && Math; all[key] = 5;",
    "const all = (() => 1) && Math; all[key] = 5;",
    "const all = /[/]/ && Math; all[key] = 5;",
    "const all = `${1}` && Math; all[key] = 5;",
    "const one = Math, all = one; all[key] = 5;",
    "let other; const all = other = Math; all[key] = 5;",
    "const all = globalThis.Math; all[key] = 5;",
    "const all\n  // a\n  = Math; all[key] = 5;",
    "const held = { all: 1 }; (text || Math)[key] = 5;",
    "if (key) return (Math)[key] = 5;",
    "((all) => { all[key] = 5; })(Math);",
    "((all) => all[key] = 5)(Math);",
    "(function (one, all) { all[key] = 5; })(1, Math);",
    "(function (all) { all[key] = 5; }(Math));",
    "(function run(all) { all[key] = 5; }(Math));",
    "(function* (all) { all[key] = 5; }(Math)).next();",
    "(function (all) { if (all) { all[key] = 5; } } /* a */ (Math));",
    "Object.defineProperty(Math, 'max', { value: 5 });",
    "Object.defineProperty(Math, key, { value: 5 });",
    "Object . defineProperty /* a */ (/* b */ Math, 'max', { value: 5 });",
    "(Object).defineProperty(Math, key, { value: 5 });",
    "Object?.defineProperty?.(Math, key, { value: 5 });",
    "Object.assign(key && Math, { max: 5 });",
    "Object.assign(Math, { [key]: 5 });",
    "Reflect.set(Math, key, 5);",
    "Reflect.deleteProperty(Math, key);",
    "[Math[key], text] = [5, text];",
    "Math = { max: () => 5 };",
  ])("may break when the package runs %j", (code) => {
    expect(isKept(MAX_LAW, code)).toBe(false);
  });

  it.each([
    "[].constructor.prototype[key] = 5;",
    "[]['constructor'].prototype[key] = 5;",
    "[][`__proto__`][key] = 5;",
    "const name = 'constructor'; [][name].prototype[key] = 5;",
    "const held = []; held/* a. */.__proto__[key] = 5;",
    "const held = []; held[/* a */ '__proto__'][key] = 5;",
    "++[].__proto__[key];",
    "const one = [], held = one; held.__proto__[key] = 5;",
    "const held = text || [], other = held.__proto__; other[key] = 5;",
    "const held = text ? { a: 1 } : [1]; held.__proto__[key] = 5;",
    "((held) => { held[key] = 5; })([].__proto__);",
    "((held) => { held[key] = 5; })([]/* a */['__proto__']);",
    "Object.assign([].__proto__, { [key]: 5 });",
    "Object.assign(([]).__proto__, { [key]: 5 });",
    "Object.getPrototypeOf([])[key] = 5;",
    "const held = Object.getPrototypeOf([]); held[key] = 5;",
    "if (key) text = text; else [].constructor.prototype[key] = 5;",
    "for (const one of [5]) [].constructor.prototype[key] = one;",
    "delete [].constructor.prototype\n.includes;",
    "delete [].__proto__[key];",
    "const held = []['__proto__']; [held[key]] = [5];",
    "++{}.__proto__[key];",
    "({ __proto__: 'a' }).__proto__[key] = 5;",
    "'a' /* a */ .// b's 'c\n__proto__[key] = 5;",
    "for (/a/.constructor // c\n [key] in { a: 1 });",
  ])("about a list may break when the package runs %j", (code) => {
    expect(isKept(LIST_LAW, code)).toBe(false);
  });

  it.each([
    "'a'[0]['constructor'].prototype[key] = () => 5;",
    "const held = ''; held.__proto__[key] = () => 5;",
    "const held = 'ab'; held[1].__proto__[key] = () => 5;",
    "delete 'a'.__proto__[key];",
    "delete 'a'.__proto__.trim;",
  ])("about a text may break when the package runs %j", (code) => {
    const law =
      'export const isIn = TLA.forall((step: 0 | 1) => "ab".trim() === "ab" || step > 1);';
    expect(isKept(law, code)).toBe(false);
  });

  it.each([
    "Math.__proto__ = text;",
    "Math['__proto__'] = text;",
    "({ text: Math.__proto__ } = { text });",
    "[Math.__proto__] = [text];",
    "Object.setPrototypeOf(Math, text);",
    "const held = Math; held.__proto__ = text;",
    "const held = Math; [held.__proto__] = [text];",
  ])("about an inherited member may break when the package runs %j", (code) => {
    const law =
      "export const isIn = TLA.forall((step: 0 | 1) => Math.valueOf() === Math || step > 1);";
    expect(isKept(law, code)).toBe(false);
  });

  it.each([
    "const held = {}; held[key] = 5; Error.prepareStackTrace = undefined;",
    "const held = []; held[key] = 5; held.length = 0; Error.stackTraceLimit = 0;",
    "const held = new Map(); held.max = Math.min; Error.stackTraceLimit = 0;",
    "const held = key + Math; held[key] = 5;",
    "const held = typeof Math; held[key] = 5;",
    "const held = Math ? {} : []; held[key] = 5;",
    "const held = Object.create(Math); held[key] = 5;",
    "const held = (Math, {}); held[key] = 5;",
    "const held = { max: Math }; held[key] = 5;",
    "// Math.\nconst held = {}; // Math.\nheld[key] = Math;",
    "((held) => { held[key] = 5; })({}); const all = Math;",
    "let held = {}; held[key] = 5; try { held = {}; } catch (error) {} (held = {}) && Math;",
    "Object.assign({}, Math);",
  ])("hold when the package only runs %j", (code) => {
    expect(isKept(MAX_LAW, code)).toBe(true);
    expect(isKept(LIST_LAW, code)).toBe(true);
  });
});

describe("an export that stops inside a package", () => {
  const change = "export const change = () => { Math.max = () => 5; };";
  const inBlock = `export const pad = (text) => { const size = text.charCodeAt(0); return size; };\n${change}`;
  const call =
    'import { pad } from "pad"; export const load = (text: string): number => pad(text) as number;';

  const compile = (code: string) =>
    compileSymbolicProofSpec({
      source: desugar(`import { TLA } from "tla"; ${code}`, "/main.ts", "prove"),
      fileName: "/main.ts",
      files: new Map([
        ["/node_modules/pad/package.json", '{"name":"pad","type":"module","exports":"./index.js"}'],
        ["/node_modules/pad/index.js", inBlock],
      ]),
    });

  it("is left out at once when the laws read no state", () => {
    const made = compile(`${call} export const isSmall = TLA.forall((step: 0 | 1) => step < 2);`);
    expect(made.source).toContain("\nisSmall ==\n  TRUE\n");
    expect(made.assumptions).toContain("load changes nothing that the laws and the contracts read");
  });

  it.each([
    ["its own code stops", "const size = text.charCodeAt(0); return size;", "() => 1"],
    ["a contract reads the state", "return pad(text) as number;", "() => count"],
  ])("is followed in parts when %s", (_name, body, read) => {
    const code = `import { pad } from "pad"; let count = 1;
export const load = (text: string): number => { ${body} };
export const set = () => { count = 1; };
export const read = ${read};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);`;
    const made = compile(code);
    expect(made.source).toContain("\nreadContract ==\n  TRUE\n");
    expect(made.assumptions).not.toContain(
      "load changes nothing that the laws and the contracts read",
    );
  });

  it("is followed when a contract reads the state that it changes afterwards", () => {
    const code = `import { pad } from "pad"; let count = 0;
export const load = (text: string): number => { const size = pad(text) as number; count = 5; return size; };
export const read = (): number => count;
TLA.contract(read, ({ exit }) => !exit.ok || exit.value === 0 || exit.value === 5);`;
    expect(compile(code).source).toContain("count = 0 \\/ count = 5");
  });

  it.each([
    ["a block", inBlock],
    ["an expression", `export const pad = (text) => text.charCodeAt(0);\n${change}`],
    [
      "an object that holds the function",
      `const change = () => { Math.max = () => 5; }; export const all = { change }; export const pad = (text) => text.charCodeAt(0);`,
    ],
  ])("keeps Math.max in %s when only an unused function replaces it", (_name, code) => {
    expect(isProved(`${call} ${MAX_LAW}`, { "index.js": code }, { hasTypes: false })).toBe(true);
  });

  it.each([
    ["a block", "{ Math.max = () => 5; const size = text.charCodeAt(0); return size; }"],
    ["an expression", "(Math.max = () => 5, text.charCodeAt(0))"],
    ["a function that it calls", "{ change(); const size = text.charCodeAt(0); return size; }"],
  ])("loses Math.max when it replaces it in %s", (_name, body) => {
    const code = `export const pad = (text) => ${body};\n${change}`;
    expect(isProved(`${call} ${MAX_LAW}`, { "index.js": code }, { hasTypes: false })).toBe(false);
  });
});

describe("a law beside an async export and a package function that replaces Math.max", () => {
  const CHANGE = "const change = () => { Math.max = () => 5; };";
  const OTHER_LAW = "export const isIn = TLA.forall((step: 0 | 1) => Math.min(step, 0) < 2);";

  it.each([
    ["an exported function", `export ${CHANGE} ${PLAIN}`],
    ["a function of the module", `${CHANGE} ${PLAIN}`],
    ["a function declaration", `${PLAIN} export function change() { Math.max = () => 5; }`],
    [
      "a function in the list of exports",
      `${CHANGE} const pad = (text) => text; export { change, pad };`,
    ],
    ["a function inside it", `${PLAIN} export const change = () => () => { Math.max = () => 5; };`],
  ])("proves when nothing names %s", (_name, code) => {
    expect(isProved(`${CALL} ${MAX_LAW}`, { "index.js": code }, { hasTypes: true })).toBe(true);
  });

  it.each([
    [
      "the package calls it",
      `${CHANGE} export const pad = (text) => { change(); return text; };`,
      CALL,
    ],
    [
      "the package holds it in a list",
      `${CHANGE} const all = [change]; export const pad = () => all[0]();`,
      CALL,
    ],
    [
      "it runs as the package loads",
      `${PLAIN} const change = (() => { Math.max = () => 5; })();`,
      CALL,
    ],
    [
      "the program imports it",
      `export ${CHANGE} ${PLAIN}`,
      'import { change } from "pad"; export const load = async () => (change as any)();',
    ],
    [
      "the program imports it under another name",
      `export ${CHANGE} ${PLAIN}`,
      'import { change as run } from "pad"; export const load = async () => (run as any)();',
    ],
    [
      "the program imports the whole package",
      `export ${CHANGE} ${PLAIN}`,
      'import * as all from "pad"; export const load = async () => { for (const key of Object.keys(all)) (all as any)[key](); };',
    ],
    [
      "the package imports itself",
      `import * as all from "./index.js"; export ${CHANGE} export const pad = () => all["cha" + "nge"]();`,
      CALL,
    ],
    [
      "the package loads itself later",
      `export ${CHANGE} export const pad = async () => (await import("./index.js"))["cha" + "nge"]();`,
      CALL,
    ],
    ["the package runs text", `${CHANGE} export const pad = () => eval("cha" + "nge()");`, CALL],
    ["the package escapes the name", `${CHANGE} export const pad = () => ch\\u0061nge();`, CALL],
    [
      "the program exports the whole package",
      `export ${CHANGE} ${PLAIN}`,
      `${CALL} export * from "pad";`,
    ],
    [
      "the package exports it under another name",
      `${CHANGE} ${PLAIN} export { change as run };`,
      'import { run } from "pad"; export const load = async () => (run as any)();',
    ],
    [
      "the program hands it to a caller",
      `${CHANGE} const pad = (text) => text; export { change, pad };`,
      `${CALL} export { change } from "pad";`,
    ],
    [
      "it's the default export",
      `${PLAIN} export default function change() { Math.max = () => 5; }`,
      'import run from "pad"; export const load = async () => (run as any)();',
    ],
  ])("doesn't prove when %s", (_name, code, main) => {
    expect(isProved(`${main} ${MAX_LAW}`, { "index.js": code }, { hasTypes: true })).toBe(false);
    expect(isProved(`${main} ${OTHER_LAW}`, { "index.js": code }, { hasTypes: true })).toBe(true);
  });
});
