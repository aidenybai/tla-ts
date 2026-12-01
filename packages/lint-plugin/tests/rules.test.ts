import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";
import plugin from "../src/index";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const runRule = (name: string, valid: string[], invalid: Record<string, string[]>) =>
  ruleTester.run(name, plugin.rules[name], {
    valid,
    invalid: Object.entries(invalid).map((entry) => ({
      code: entry[0],
      errors: entry[1].map((messageId) => ({ messageId })),
    })),
  });

runRule(
  "boolean-prefix",
  [
    "const isReady = true;",
    "const hasItems = items.length > 0;",
    "let didMove = false;",
    "const IS_DEBUG = !isProduction;",
    "const run = (shouldStop: boolean, isStrict = false) => shouldStop && isStrict;",
    "const count = left + right;",
    "const name = first || second;",
    "const isPrime: (value: number) => boolean = check;",
  ],
  {
    "const ready = true;": ["prefix"],
    "const empty = items.length === 0;": ["prefix"],
    "const island = !water;": ["prefix"],
    "const run = (strict: boolean, quiet = false) => strict && quiet;": ["prefix", "prefix"],
    "let found: boolean;": ["prefix"],
  },
);

runRule(
  "no-abbreviations",
  ["const index = 0;", "try {} catch (error) {}", "const read = (options: Options) => options;"],
  {
    "const idx = 0;": ["abbreviation"],
    "try {} catch (err) {}": ["abbreviation"],
    "const read = (opts = {}, ctx: Context) => opts;": ["abbreviation", "abbreviation"],
  },
);

runRule(
  "no-alias-imports",
  [
    'import { resolve } from "node:path";',
    'import React from "react";',
    'import { default as plugin } from "./plugin";',
  ],
  { 'import { resolve as pathResolve } from "node:path";': ["alias"] },
);

runRule(
  "no-boxed-let",
  [
    "let end = 0; end = 1;",
    "const box = { value: 0 }; read(box); box.value = 1;",
    "const box = { value: 0 }; read(box.value);",
    "const point = { value: 0, label: name }; point.value = 1;",
  ],
  {
    "const end = { value: 0 }; end.value = 1;": ["box"],
    "const end = { current: 0 }; const advance = () => end.current++;": ["box"],
  },
);

runRule("no-caches", ["const names = new Map();", "const cacheSize = 10;"], {
  "const nameCache = new Map();": ["cache"],
  "class Rewriter { private cache = new WeakMap(); }": ["cache"],
  "const memo = new Map();": ["cache"],
});

runRule(
  "no-comments",
  [
    "#!/usr/bin/env node\nrun();",
    "// oxlint-disable-next-line no-console\nrun();",
    "// @ts-expect-error\nrun();",
    "// HACK: the driver drops the first event\nrun();",
    "// Deviation from TLC: an empty set has no largest element\nrun();",
    "// https://github.com/tlaplus/tlaplus/issues/1\nrun();",
    "// V8 rounds this half to even\nrun();",
    "/** Reads a spec. */\nexport const read = () => 1;",
    "interface Options {\n  /** Where the spec is. */\n  path: string;\n}",
    'const spec = "\\\\* not a comment";',
  ],
  {
    "// Reads the value\nread();": ["comment"],
    "// HACK:\nrun();": ["comment"],
    "// TODO: remove\nrun();": ["comment"],
    "/** Reads a spec. */\nconst read = () => 1;": ["comment"],
    "// V8 rounds this half to even,\n// so add a half first\nrun();": ["paragraph"],
    "/**\n * Reads a spec.\n * Slowly.\n */\nexport const read = () => 1;": ["paragraph"],
    "read(); // Reads\nwrite(); // Writes": ["comment", "comment"],
  },
);

runRule(
  "no-destructuring",
  [
    "const read = (options: Options) => options.path;",
    "const [first, second] = split(text);",
    "for (const [key, value] of entries) run(key, value);",
    "const { className, ...rest } = props;",
    'const run = async () => { const { read } = await import("./read"); return read; };',
  ],
  {
    "const read = ({ path }: Options) => path;": ["parameter"],
    "const read = ({ path } = {}) => path;": ["parameter"],
    "entries.map(([key]) => key);": ["parameter"],
    "const { path } = options;": ["variable"],
    "const [first] = items;": ["variable"],
  },
);

runRule(
  "no-forwarding-modules",
  ['import { read } from "./read";\nexport const value = read();', 'import "./setup";'],
  {
    'export { read } from "./read";': ["forward"],
    'export * from "./read";': ["forward"],
    'import { read } from "./read";\nexport { read };': ["forward"],
  },
);

runRule(
  "no-fs-import",
  [
    'import type { Stats } from "node:fs";',
    'import { join } from "node:path";',
    'const fileSystem = process.getBuiltinModule("node:fs");',
  ],
  {
    'import { readFileSync } from "node:fs";': ["import"],
    'import * as fs from "fs";': ["import"],
    'import { readFile } from "node:fs/promises";': ["import"],
    'const load = () => import("node:fs");': ["import"],
  },
);

runRule(
  "no-generated-destructuring",
  [
    'const run = new Function("state", `const v0 = state[0]; return v0;`);',
    "const text = `const [first] = items;`;",
    'const run = new Function("state", `const { size } = state; return size;`);',
  ],
  {
    'const run = new Function("state", `const [${names}] = state; return ${body};`);': [
      "destructuring",
    ],
    'const code = "let [first] = state;";\nconst run = new Function("state", code);': [
      "destructuring",
    ],
  },
);

runRule(
  "no-identifier-aliases",
  [
    "const read = (value: string) => { const copy = value.trim(); return copy; };",
    "let head = first(); const start = head; head = next(head);",
    "const LIMIT = 1; const limit = LIMIT;",
  ],
  { "const read = (value: string) => { const copy = value; return copy; };": ["alias"] },
);

runRule(
  "no-inline-exported-types",
  [
    "const read = (entry: { path: string }) => entry;",
    "export const read = (entry: Entry): Result => parse(entry);",
  ],
  {
    "export const read = (entry: { path: string }) => entry;": ["inline"],
    "export const read = (): { path: string } => entry;": ["inline"],
  },
);

runRule("no-mocks", ["const run = fn();", 'vi.waitFor(() => expect(text).toBe("a"));'], {
  "const run = vi.fn();": ["mock"],
  'vi.mock("./read");': ["mock"],
});

runRule(
  "no-module-state",
  [
    'const NAMES = new Set(["a"]);',
    "const read = () => { let count = 0; count++; return count; };",
    "const names = []; names.push(first);",
  ],
  {
    "let count = 0; const next = () => count++;": ["state"],
    "export let count = 0; export const next = () => { count = 1; };": ["state"],
    "const seen = new Set(); const mark = (id) => seen.add(id);": ["state"],
  },
);

runRule("no-nested-types", ["interface Entry { path: string }", "type Id = string | number;"], {
  "const read = () => { interface Entry { path: string } };": ["nested"],
  "const read = () => { type Id = string | number; };": ["nested"],
});

runRule(
  "no-nondeterministic-tests",
  ["const time = new Date(0);", "const value = Math.floor(1.5);"],
  {
    "const value = Math.random();": ["nondeterministic"],
    "const time = Date.now();": ["nondeterministic"],
    "const time = new Date();": ["nondeterministic"],
  },
);

runRule(
  "no-passthrough-functions",
  [
    "const read = (path) => parse(path, true);",
    "const read = (path, text) => parse(text, path);",
    "const read = (path) => files.parse(path);",
    "const read: Reader = (path) => parse(path);",
  ],
  {
    "const read = (path) => parse(path);": ["passthrough"],
    "const read = (path, text) => { return parse(path, text); };": ["passthrough"],
  },
);

runRule(
  "no-single-use-variables",
  [
    "const read = () => { const text = load(); check(text); return text; };",
    "const read = () => { const text: Text = load(); return text; };",
    "const read = () => { const inner = () => inner; return inner; };",
    "const read = () => load();",
  ],
  { "const read = () => { const text = load(); return text; };": ["inline"] },
);

runRule(
  "no-throw-closures",
  [
    "const read = (index) => { if (index < 0) throw createError(describeIndex, index); return index; };",
    "const read = () => { throw new ReadError(() => LIMIT); };",
    "const read = (items) => { throw new ReadError(items.map((item) => item.name)); };",
    "const read = (index) => { const describe = () => index; return describe; };",
    "const create = (limit) => (index) => { throw new ReadError(() => limit); };",
  ],
  {
    "const read = (index) => { throw createError(() => describeIndex(index)); };": ["closure"],
    "const read = (items, limit) => { throw new ReadError(items.filter((item) => item > limit)); };":
      ["closure"],
    "function read(index) { throw createError(function () { return index; }); }": ["closure"],
    "const read = (items) => { for (const item of items) { if (!item) throw new ReadError(() => item); } };":
      ["closure"],
  },
);

runRule(
  "no-throw-helpers",
  [
    "const read = () => { if (isDone) throw new ReadError(); return 1; };",
    "expect(() => { throw new ReadError(); });",
  ],
  {
    "const fail = (message) => { throw new ReadError(message); };": ["helper"],
    "function fail() { throw new ReadError(); }": ["helper"],
  },
);

runRule(
  "no-timeouts",
  [
    "// HACK: the socket reports ready too early\nsetTimeout(run, 10);",
    'it("reads", () => {});',
    'it.each([1, 2])("reads", () => {});',
  ],
  {
    "setTimeout(run, 10);": ["hack"],
    'it("reads", () => {}, 10_000);': ["test"],
    'it("reads", { timeout: 10_000 }, () => {});': ["test"],
    "beforeAll(start, 60_000);": ["test"],
  },
);

runRule(
  "no-unnamed-errors",
  ["const read = () => { throw new ReadError(); };", "const read = () => { throw error; };"],
  {
    'const read = () => { throw new Error("no file"); };': ["unnamed"],
    'const read = () => { throw TypeError("no file"); };': ["unnamed"],
  },
);

runRule(
  "no-unpassed-parameters",
  [
    "const read = (path, isStrict = false) => path; read(first); read(second, true);",
    "export const read = (path, isStrict = false) => path; read(first);",
    "const read = (path, isStrict = false) => path; paths.map(read);",
    "const read = (path, options = {}) => path; read(first, given);",
  ],
  {
    "const read = (path, isStrict = false) => path; read(first);": ["never"],
    "const read = (path: string, mode?: Mode) => path; read(first);": ["never"],
    "const read = (path, isStrict = false) => path; read(first, true);": ["always"],
  },
);

runRule(
  "prefer-arrow-functions",
  [
    "const read = () => 1;",
    "const reader = { read() { return 1; } };",
    "class Reader { read() { return 1; } get path() { return this.name; } }",
    "function* walk() { yield 1; }",
    "const paint = function () { return this.frame; };",
    "const count = function () { return arguments.length; };",
    "start(function paint() { start(paint); });",
    "function read(path: string): string;\nfunction read(path: string) { return path; }",
    "function isEntry(value: unknown): value is Entry { return true; }",
  ],
  {
    "function read() { return 1; }": ["arrow"],
    "export default function read() { return 1; }": ["arrow"],
    "const read = function () { return 1; };": ["arrow"],
    "class Reader { read() { return [function () { return 1; }, this]; } }": ["arrow"],
  },
);

runRule(
  "prefer-cn",
  ['const view = <a className="one" />;', 'const view = <a className={cn("one", two)} />;'],
  {
    "const view = <a className={`one ${two}`} />;": ["cn"],
    'const view = <a className={"one " + two} />;': ["cn"],
  },
);

runRule(
  "no-domain-scans",
  [
    "const index = getFieldSlots(field)[getShape(record)];",
    "const position = names.indexOf(name);",
    "const isKnown = record.domain.length > 0;",
  ],
  {
    "const index = record.domain.indexOf(field);": ["scan"],
    "const position = value.domain.findIndex((key) => isEqual(key, element));": ["scan"],
    "const hasField = this.record.domain.includes(name);": ["scan"],
  },
);

runRule(
  "prefer-bitsets",
  [
    "const seen = new Uint8Array(count);",
    "const names = new Set<string>();",
    "const ids = new Set();",
  ],
  { "const seen = new Set<number>();": ["bitset"] },
);

runRule(
  "prefer-typed-arrays",
  [
    "const counts = new Int32Array(length);",
    "const names = Array.from({ length }, () => '');",
    "const lists = Array.from({ length }, () => []);",
    "const values = new Array(length).fill(undefined);",
  ],
  {
    "const counts = Array.from({ length }, () => 0);": ["typed"],
    "const slots = new Array(length).fill(-1);": ["typed"],
  },
);

runRule(
  "no-joined-keys",
  [
    "const value = table.get(`${module}.${name}`);",
    "seen.add(`file ${index}`);",
    "const value = table.get(key);",
    "const value = table.get(`${name}`);",
  ],
  {
    "const value = table.get(`${left},${right}`);": ["joined"],
    "pairs.set(`${from}|${to}|${depth}`, edge);": ["joined"],
    "if (seen.has(`${row}:${column}`)) return;": ["joined"],
  },
);

runRule(
  "no-json-clones",
  ["const value = JSON.parse(text);", "const text = JSON.stringify(value);"],
  { "const copy = JSON.parse(JSON.stringify(value));": ["clone"] },
);

runRule("no-property-deletes", ["table.delete(key);", "record.field = undefined;"], {
  "delete record.field;": ["delete"],
  "delete table[key];": ["delete"],
});

runRule("no-queue-shifts", ["const first = queue[head++];", "const shifted = bits.shift(2);"], {
  "const first = queue.shift();": ["shift"],
});

runRule(
  "no-inline-intl",
  [
    'const FORMAT = new Intl.NumberFormat("en-US", { style: "percent" });',
    "const format = (locale: string) => new Intl.NumberFormat(locale).format(1);",
  ],
  {
    'const format = (value: number) => new Intl.NumberFormat("en-US").format(value);': ["intl"],
    'const format = () => new Intl.DateTimeFormat("en", { year: "numeric" });': ["intl"],
  },
);

runRule(
  "no-loop-finds",
  [
    "const index = ids.findIndex((id) => id === target);",
    "for (const row of rows) { const cells = row.cells; cells.find((cell) => cell.id === row.id); }",
    "for (const row of rows) { users.find((user) => user.age > row.age); }",
  ],
  {
    "for (const row of rows) { users.find((user) => user.id === row.userId); }": ["find"],
    "rows.forEach((row) => users.findIndex((user) => { return user.id === row.userId; }));": [
      "find",
    ],
  },
);

runRule(
  "no-loop-regexps",
  [
    'const PATTERN = new RegExp("a+b");',
    'const match = (text: string) => new RegExp("a+").test(text);',
  ],
  {
    "for (const name of names) { new RegExp(name).test(text); }": ["regexp"],
    "names.map((name) => RegExp(`^${name}`));": ["regexp"],
    "while (isRunning) { const pattern = new RegExp(source); }": ["regexp"],
  },
);

runRule(
  "no-map-filter-passes",
  [
    "const names = users.flatMap((user) => (user.name ? [user.name] : []));",
    "const names = [first, second].map(getName).filter(Boolean);",
    "const adults = users.map(getAge).filter((age) => age > 18);",
  ],
  {
    "const names = users.map((user) => user.name).filter(Boolean);": ["passes"],
    "const names = users.map(getName).filter((name) => name);": ["passes"],
  },
);

runRule(
  "no-sort-for-extremes",
  ["const sorted = values.toSorted(compare);", "const first = values[0];"],
  {
    "const smallest = values.sort(compare)[0];": ["extreme"],
    "const largest = values.toSorted(compare).at(-1);": ["extreme"],
    "const largest = values.sort()[values.length - 1];": ["extreme"],
  },
);
