import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import {
  copyFixtures,
  getExit,
  isViolatedInNode,
  runCli,
  runNode,
  SOURCE_CLI,
} from "./typescript-cli-harness";

// A program that checks the facts that Node prints of it, or other facts.
const writeFacts = (
  file: string,
  getText: (check: string) => string,
  options: { isWrong: boolean },
) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, file), getText("console.log(facts);"));
  const facts = runNode(directory, file).stdout.trim();
  writeFileSync(
    join(directory, file),
    getText(
      `if (facts !== ${JSON.stringify(options.isWrong ? `${facts}|` : facts)}) throw new Error(facts);`,
    ),
  );
  return directory;
};

const getUnmodeledStop = (member: string) =>
  `tla-ts can't run Node's ${member}, which it doesn't model yet`;

const ESBUILD_0_28_2_HELPERS = `var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
`;
const TYPESCRIPT_6_0_3_HELPERS = `"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
`;

describe("the CLI with TypeScript files", () => {
  describe("reports the syntax that Node's stripping rejects as Node does", () => {
    const getRun = (files: Record<string, string>) => {
      const directory = copyFixtures("passing");
      for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
      return [getExit(runNode(directory, "a.ts")), getExit(runCli(directory, ["a.ts"]))];
    };

    it.each([
      [
        "a parameter property",
        "export class Counter {\n  constructor(private readonly start: number) {}\n}\nnew Counter(1);\n",
      ],
      ["an exported enum", "export enum Color { Red, Green }\nexport const red = Color.Red;\n"],
      ["an angle-bracket type assertion", "const a = <number>1;\nconsole.log(a);\n"],
      ["an exported const enum", "export const enum Color { Red }\n"],
      ["a namespace", "export namespace N { export const a = 1; }\n"],
      ["a module keyword", "module M { export type T = 1; }\nconsole.log(1);\n"],
      ["an import equals declaration", 'import fs = require("fs");\nfs.existsSync(".");\n'],
      ["an export assignment", "const a = 1;\nexport = a;\n"],
      ["a regrouping assertion", "declare const a: number;\nexport const b = a + 1 as any * 2;\n"],
      [
        "a parameter property outside a constructor implementation",
        "class C { constructor(public a: number); constructor(a: number) {} }\n",
      ],
      [
        "a parameter property outside a constructor before an enum",
        "enum E { A }\nfunction f(public a: number) {}\n",
      ],
      ["an enum over lines", "export {};\nenum E {\n  A,\n}\nconst x = 1;\n"],
      ["an enum after tabs", "x\t;\n\tenum E { A }\n\t\ty;\n"],
      ["a with statement after an enum", "enum E { A }\nwith (Math) {}\n"],
      ["a function as a loop body", "while (Math.random() > 2) function f() {}\n"],
      [
        "a parameter property before a with statement",
        "class K { m(public a: number) {} }\nwith (Math) {}\n",
      ],
      [
        "a parameter property in a declared class",
        "declare class C { constructor(public a: number); }\n",
      ],
      [
        "a parameter property in a declared namespace",
        "declare namespace N { class C { constructor(public a: number); } }\n",
      ],
      [
        "a parameter property in a declared module",
        'declare module "m" { class C { constructor(private a: number); } }\n',
      ],
      [
        "a parameter property in a global declaration",
        "export {};\ndeclare global { class C { constructor(public a: number); } }\n",
      ],
      [
        "a parameter property in a function overload",
        "function f(public a: number): void;\nfunction f(a: number) {}\n",
      ],
      [
        "a parameter property in a method overload",
        "class C {\n  m(public a: number): void;\n  m(a: number) {}\n}\n",
      ],
      [
        "a parameter property in a declared function",
        "declare function f(public a: number): void;\n",
      ],
      [
        "a parameter property in an abstract method",
        "abstract class C { abstract m(public a: number): void; }\n",
      ],
      ["a parameter property in a function type", "let x: (public a: number) => void;\n"],
      [
        "a parameter property in a constructor type",
        "type F = new (public a: number) => object;\n",
      ],
      ["a parameter property in an interface", "interface I { m(public a: number): void; }\n"],
      ["a parameter property in a type literal", "type T = { m(public a: number): void };\n"],
      [
        "a parameter property in an exported default interface",
        "export default interface I { m(public a: number): void }\n",
      ],
      [
        "a parameter property in an exported declared function",
        "export declare function f(public a: number): void;\n",
      ],
      [
        "an enum before a parameter property that Node's parser ignores",
        "enum E { A }\nexport const f = <T,>(public a: T) => a;\n",
      ],
      [
        "a with statement after one that Node's parser ignores",
        "export const f = <T,>(a: T) => { with (Math) {} };\nwith (Math) {}\n",
      ],
      [
        "a parameter property in the parameters of an arrow with a return type",
        "export const f = (a: (public b: number) => void): number => 1;\n",
      ],
      [
        "a with statement in the body of an arrow with a return type",
        "export const f = (a: number): number => {\n  with (Math) {}\n  return a;\n};\n",
      ],
      [
        "an enum before a with statement that Node's parser ignores in a conditional expression",
        "enum E { A }\nexport const x = Math.random() > 2 ? (a: number): number => {\n  with (Math) {}\n  return a;\n} : 0;\n",
      ],
      [
        "a with statement in a conditional expression's condition after an enum",
        "enum E { A }\nexport const x = ((a: number): number => {\n  with (Math) {}\n  return a;\n}) ? 1 : 0;\n",
      ],
    ])("reports %s", (_title, source) => {
      const [node, cli] = getRun({ "a.ts": source });
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    it("reports an enum in an ES module", () => {
      const [node, cli] = getRun({
        "package.json": '{ "type": "module" }\n',
        "a.ts": "export enum Color { Red }\n",
      });
      expect(node[1]).not.toContain("triggerUncaughtException");
      expect(cli).toEqual(node);
    });

    it.each([
      ["a declared enum", "declare enum E { A }\nconsole.log(1);\n"],
      ["a namespace of types", "namespace N { export type T = 1; }\nconsole.log(1);\n"],
      [
        "a type-only import equals declaration",
        'import type fs = require("fs");\nconsole.log(1);\n',
      ],
      [
        "a file with CRLF line endings",
        "const a: number = 1;\r\nexport const b = (): number => a;\r\n",
      ],
      [
        "a file with a wide character",
        'const a: string = "中";\nexport const b = (): string => a;\n',
      ],
      [
        "readonly and accessibility modifiers outside parameters",
        'type T = { readonly a: string; readonly b: readonly number[] };\nclass C {\n  private readonly x = 1;\n  public get y(): number { return this.x; }\n}\nexport const t: T = { a: "", b: [] };\nexport const getY = (): number => new C().y;\n',
      ],
      [
        "generic arrows",
        'export const id = <T,>(a: T): T => a;\nexport const pair = <A, B>(a: A, b: B): [A, B] => [a, b];\nid(pair(1, "x"));\n',
      ],
      [
        "a parameter property in an arrow's return type",
        "export const f = (a: number): ((public b: number) => void) => () => {};\n",
      ],
      [
        "a parameter property in a call's type arguments",
        "const f = <T,>(a?: T) => a;\nf<(public a: number) => void>();\n",
      ],
      [
        "a parameter property in a new expression's type arguments",
        "class C<T> {}\nnew C<(public a: number) => void>();\n",
      ],
      [
        "a parameter property in a tagged template's type arguments",
        "const t = (s: TemplateStringsArray) => s;\nt<(public a: number) => void>`x`;\n",
      ],
      [
        "a parameter property in an instantiation expression",
        "const f = <T,>(a?: T) => a;\nconst g = f<(public a: number) => void>;\nexport const run = () => g();\n",
      ],
      [
        "a parameter property in an extends clause's type arguments",
        "class B<T> {}\nclass C extends B<(public a: number) => void> {}\n",
      ],
      [
        "a parameter property in an implements clause's type arguments",
        "interface I<T> {}\nclass C implements I<(public a: number) => void> {}\n",
      ],
      [
        "a parameter property in an infer constraint",
        "type T<X> = X extends [infer U extends (public a: number) => void] ? U : 1;\n",
      ],
      [
        "a parameter property in an exported interface",
        "export interface I { m(public a: number): void }\nexport const run = (): number => 1;\n",
      ],
      [
        "a parameter property in an exported type",
        "export type F = (public a: number) => void;\nexport const run = (): number => 1;\n",
      ],
      [
        "a parameter property in an exported abstract class's abstract method",
        "export abstract class C { abstract m(public a: number): void; }\nexport const run = (): number => 1;\n",
      ],
      [
        "a parameter property in a type in a conditional expression's arrow",
        "const g = [].length > 0 ? (a: number): number => {\n  let f: (public b: number) => void;\n  return a;\n} : 0;\nexport const run = (): number => 1;\n",
      ],
    ])("runs %s, which Node strips", (_title, source) => {
      const [node, cli] = getRun({ "a.ts": source });
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
    });

    it("checks an entry whose exports and typed exit condition it rewrites", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "a.ts"),
        "export const stop = () => process.exit();\nlet count!: 0 | 1 | 2;\nif ((count as number) === 2) process.exit();\nexport const bump = (by: 0 | 1): number => {\n  if (count >= 2) return (undefined as unknown as { n: number }).n;\n  count = (count + by) as 0 | 1 | 2;\n  return count satisfies number;\n};\n",
      );
      const result = runCli(directory, ["a.ts"]);
      expect(result.status).toBe(14);
      expect(result.stdout).toContain(
        "\"bump throws: TypeError: Cannot read properties of undefined (reading 'n') (arguments <<0>>, at a.ts:4)\"\nError: The behavior up to this point is:\nState 1: <Initial predicate>\ncount = 1\n\nState 2: <bump(1) ",
      );
    });

    it.each([
      [
        "a wide character on the line before the span",
        'const a = "中";\nenum E { A }\n',
        'const a = "中";\nenum E { A }\n^^^^^^^^^^^^',
      ],
      [
        "a wide character on the line after the span",
        'enum E { A }\nconst a = "中";\n',
        'enum E { A }\n^^^^^^^^^^^^\nconst a = "中";',
      ],
      [
        "a wide character after the span on its line",
        'enum E { A }; const a = "中";\n',
        'enum E { A }; const a = "中";\n^^^^^^^^^^^^',
      ],
      [
        "wide characters on the lines of a span over lines",
        'const a = "中"; enum E {\n  A = "中".length,\n  B }\n',
        '  > const a = "中"; enum E {\n      A = "中".length,\n  >   B }',
      ],
      ["CRLF line endings", "x;\r\nenum E { A }\r\ny;\r\n", "x;\nenum E { A }\n^^^^^^^^^^^^\ny;\r"],
      [
        "CRLF line endings and a span over lines",
        "x;\r\nenum E {\r\n  A }\r\ny;\r\n",
        "    x;\n  > enum E {\n  >   A }\n    y;\r",
      ],
    ])("prints Node's frame for an error in a file with %s", (_title, source, frame) => {
      const [node, cli] = getRun({ "a.ts": source });
      expect(node[1]).toContain(`\n${frame}\n\nSyntaxError`);
      expect(cli).toEqual(node);
    });

    it.each([
      ["a wide character before the span on its line", 'const a = "中"; enum E { A }\n'],
      ["a lone CR before the span's line", "x;\ry;\nenum E { A }\n"],
      ["a line separator before the span's line", "x;\u2028y;\nenum E { A }\n"],
    ])("says it can't print Node's frame for an error in a file with %s", (_title, source) => {
      const [node, cli] = getRun({ "a.ts": source });
      expect(node[0]).toBe(1);
      expect(cli[1]).toContain("tla-ts can't print Node's code frame");
    });

    it.each([
      ["a parameter property", "a generic arrow", "export const f = <T,>(public a: T) => a;\n"],
      [
        "a `with` statement",
        "a generic arrow",
        "export const f = <T,>(a: T) => { with (Math) {} };\n",
      ],
      [
        "a declaration as a statement body",
        "a generic arrow",
        "export const f = <T,>(a: T) => { if (a) function g() {} };\n",
      ],
      [
        "a `with` statement",
        "a generic arrow",
        "export const f = async <T,>(a: T) => { with (Math) {} };\n",
      ],
      [
        "a parameter property",
        "an exported TypeScript declaration",
        "export abstract class C { m(public a: number) {} }\n",
      ],
      [
        "a `with` statement",
        "an arrow with a return type in a conditional expression",
        "export const x = Math.random() > 2 ? (a: number): number => {\n  with (Math) {}\n  return a;\n} : 0;\n",
      ],
    ])("says it can't tell how Node treats %s inside %s", (syntax, region, source) => {
      const [node, cli] = getRun({ "a.ts": source });
      expect(node[1]).not.toContain("ERR_INVALID_TYPESCRIPT_SYNTAX");
      expect(cli[1]).toContain(`tla-ts can't tell how Node treats ${syntax} inside ${region}`);
    });
  });

  describe("reports a stripping error that Node prints in another format without crashing", () => {
    const write = (entry: string, imported: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "a.ts"), entry);
      writeFileSync(join(directory, "b.ts"), imported);
      return directory;
    };
    const entry = `import { Color } from "./b.ts"; // ${"x".repeat(62)}\nexport const getColor = () => Color.Red;\n`;
    const message = "TypeScript enum is not supported in strip-only mode";

    it("reports an imported file's error as Node does", () => {
      const directory = write(
        entry,
        `// ${"padding ".repeat(9)}\nexport enum Color { Red, Green }\n`,
      );
      const node = runNode(directory, "a.ts");
      expect(node.status).toBe(1);
      expect(node.stderr).toContain(message);
      const result = runCli(directory, ["a.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(message);
      expect(result.stderr).not.toContain("RangeError");
    });

    it("agrees with Node where the imported file strips", () => {
      const directory = write(
        entry,
        `// ${"padding ".repeat(9)}\nexport const Color = { Red: 0 };\n`,
      );
      const node = getExit(runNode(directory, "a.ts"));
      expect(node).toEqual([0, ""]);
      expect(getExit(runCli(directory, ["a.ts"]))).toEqual(node);
    });

    it("reports an entry's error that spans lines as Node does", () => {
      const directory = write("const pad = 1;\nif (pad) {\n        enum Color {\nRed }\n}\n", "");
      const node = runNode(directory, "a.ts");
      expect(node.status).toBe(1);
      expect(node.stderr).toContain(message);
      const result = runCli(directory, ["a.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(message);
      expect(result.stderr).not.toContain("RangeError");
    });
  });

  describe("says how to compile a file whose syntax Node can't strip", () => {
    const getNote = (file: string) =>
      `Node can't run this syntax. If your project compiles ${file}, add a tsconfig.json that includes it, and tla-ts will compile it too.\n`;
    const source = "enum Color {\n  Red,\n}\nif (Color.Red !== 0) throw new Error();\n";
    const TSCONFIG = '{ "compilerOptions": { "module": "nodenext" }, "include": ["*.ts"] }\n';
    const write = (files: Readonly<Record<string, string>>) => {
      const directory = join(copyFixtures("passing"), "app");
      mkdirSync(directory);
      for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(directory, name)), { recursive: true });
        writeFileSync(join(directory, name), text);
      }
      return directory;
    };
    const importing = {
      "node_modules/shades/index.d.ts": 'import "../../a.ts";\nexport type Shade = 1;\n',
      "node_modules/shades/index.js": "",
      "node_modules/shades/package.json": '{ "name": "shades", "type": "module" }\n',
      "package.json": '{ "type": "module" }\n',
      "tsconfig.json":
        '{ "compilerOptions": { "module": "nodenext", "allowImportingTsExtensions": true, "noEmit": true }, "files": ["b.ts"] }\n',
    };

    it.each([
      ["with no tsconfig.json", {}],
      ["with a tsconfig.json that leaves it out", { "tsconfig.json": '{ "files": ["b.ts"] }\n' }],
      [
        "with a tsconfig.json that reaches it only through a package",
        { ...importing, "b.ts": 'import "shades";\n' },
      ],
    ])("keeps Node's error and exit code %s", (_name, config) => {
      const directory = write({ "a.ts": source, "b.ts": "export {};\n", ...config });
      const result = runCli(directory, ["a.ts"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "a.ts")));
      expect(result.status).toBe(1);
      expect(result.stdout).toContain(getNote("this file"));
    });

    it("prints the note for an import = in a CommonJS package", () => {
      const directory = write({
        "a.ts": 'import path = require("node:path");\npath.sep;\n',
        "package.json": '{ "type": "commonjs" }\n',
      });
      const result = runCli(directory, ["a.ts"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "a.ts")));
      expect(result.stdout).toContain(getNote("this file"));
    });

    it("compiles the file once a tsconfig.json includes it", () => {
      const directory = write({ "a.ts": source, "tsconfig.json": TSCONFIG });
      const result = runCli(directory, ["a.ts"]);
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).not.toContain("Node can't run this syntax");
    });

    it.each([
      ["before", 'import "shades";\nimport "./a.ts";\n'],
      ["after", 'import "./a.ts";\nimport "shades";\n'],
    ])("compiles a file that the project imports %s a package that imports it", (_name, text) => {
      const directory = write({ ...importing, "a.ts": source, "b.ts": text });
      const result = runCli(directory, ["a.ts"]);
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).not.toContain("Node can't run this syntax");
    });

    it("names an imported file", () => {
      const directory = write({ "a.ts": 'import "./b.ts";\n', "b.ts": `export {};\n${source}` });
      const result = runCli(directory, ["a.ts"]);
      expect(result.status).toBe(255);
      expect(result.stderr).toContain("TypeScript enum is not supported in strip-only mode");
      expect(result.stderr).toContain(getNote(join(realpathSync(directory), "b.ts")));
    });

    it.each([
      [
        "a project that sets erasableSyntaxOnly",
        {
          "a.ts": source,
          "tsconfig.json": '{ "compilerOptions": { "erasableSyntaxOnly": true } }\n',
        },
      ],
      [
        "an import = in an ES module, which a project keeps",
        {
          "a.ts": 'import path = require("node:path");\npath.sep;\n',
          "package.json": '{ "type": "module" }\n',
        },
      ],
      [
        "a file that a project with erasableSyntaxOnly only imports",
        {
          "a.ts": source,
          "b.ts": 'import "./a.js";\n',
          "tsconfig.json":
            '{ "compilerOptions": { "module": "nodenext", "erasableSyntaxOnly": true }, "files": ["b.ts"] }\n',
        },
      ],
      ["a module keyword, which a project keeps", { "a.ts": "module M { export type T = 1; }\n" }],
      ["syntax that is invalid", { "a.ts": "class C { m(public a: number) {} }\n" }],
    ])("leaves the note out for %s", (_name, files) => {
      const directory = write(files);
      const result = runCli(directory, ["a.ts"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "a.ts")));
      expect(result.stdout).not.toContain("Node can't run this syntax");
    });
  });

  describe("parses a file of a long chain of JSDoc types as Node does", () => {
    const getScript = (expected: number) =>
      `${Array.from({ length: 3000 }, (_value, index) => `/** @typedef {Kind${index + 1} | ${index}} Kind${index} */`).join("\n")}\n/** @typedef {3000} Kind3000 */\n/** @type {Kind0} */\nconst kind = [0].length - 1;\nif (kind !== ${expected}) throw new RangeError("kind " + kind);\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "kinds.js"), getScript(0));
      const result = runCli(directory, ["kinds.js"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "kinds.js"), getScript(1));
      const result = runCli(directory, ["kinds.js"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "kinds.js")));
      expect(result.status).toBe(1);
    });
  });

  describe("checks under Bun the realm that the build recorded on Node", () => {
    const writeGlobal = (comparison: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "global.mjs"),
        `if (typeof Object.getOwnPropertyDescriptor(globalThis, "process").get ${comparison} "function") throw new Error("data");\n`,
      );
      return directory;
    };
    const runBun = (directory: string, args: string[]) =>
      spawnSync("bun", args, { cwd: directory, encoding: "utf8" });

    it("agrees with Node where Bun's own globals differ", () => {
      const directory = writeGlobal("!==");
      expect(runNode(directory, "global.mjs").status).toBe(0);
      expect(runBun(directory, ["global.mjs"]).status).toBe(1);
      const result = runBun(directory, [DIST_CLI, "global.mjs"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("gives a program Node's navigator", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "navigator.mjs"),
        `if (typeof navigator.language !== "string" || !navigator.userAgent.startsWith("Node.js/")) throw new Error("data");\n`,
      );
      expect(runNode(directory, "navigator.mjs").status).toBe(0);
      expect(runBun(directory, ["navigator.mjs"]).status).toBe(1);
      const result = runBun(directory, [DIST_CLI, "navigator.mjs"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeGlobal("===");
      const result = runBun(directory, [DIST_CLI, "global.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "global.mjs")));
      expect(result.status).toBe(1);
    });

    it("finds a violated invariant", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "counter.ts"),
        "let count = 0;\nexport const increment = () => { count = Math.min(3, count + 1); };\nexport const small = () => count < 3;\n",
      );
      const result = runBun(directory, [DIST_CLI, "counter.ts"]);
      expect(result.status).toBe(12);
      expect(result.stdout).toContain("Invariant small is violated");
      expect(result.stdout).toContain("4 distinct states found");
    });

    it("stops where no build recorded a realm", () => {
      const result = runBun(writeGlobal("!=="), [SOURCE_CLI, "global.mjs"]);
      expect(result.status).not.toBe(1);
      expect(result.stderr).toMatch(/tla-ts can't record the host on Bun \d/);
    });
  });

  describe.each([
    [
      "a CommonJS entry that requires a file",
      "main.cjs",
      (expected: number) =>
        `const helper = require("./helper.cjs");\nif (helper.two !== ${expected} || typeof __filename !== "string" || typeof __dirname !== "string" || module.exports !== exports) throw new Error("helper " + helper.two);\n`,
    ],
    [
      "a .js entry whose syntax makes it a module",
      "main.js",
      (expected: number) =>
        `export {};\nconst two = await Promise.resolve(2);\nif (two !== ${expected}) throw new Error("two " + two);\n`,
    ],
    [
      "a .js entry in a package of modules",
      "typed/main.js",
      (expected: number) =>
        `const two = typeof import.meta.url === "string" ? 2 : 0;\nif (two !== ${expected}) throw new Error("two " + two);\n`,
    ],
  ])("runs %s as Node does", (_value, file, getScript) => {
    const write = (expected: number) => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "typed"));
      writeFileSync(join(directory, "typed/package.json"), '{ "type": "module" }\n');
      writeFileSync(join(directory, "helper.cjs"), "module.exports = { two: 2 };\n");
      writeFileSync(join(directory, file), getScript(expected));
      return directory;
    };

    it("agrees with Node", () => {
      const directory = write(2);
      expect(runNode(directory, file).status).toBe(0);
      expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = write(3);
      const result = runCli(directory, [file]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
      expect(result.status).toBe(1);
    });
  });

  it("exits with Node's code and stderr for a module below its package, given by a relative path", () => {
    const directory = copyFixtures("passing");
    mkdirSync(join(directory, "lib"));
    writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
    const getScript = (limit: number) =>
      `const total = [1].length;\nif (total !== ${limit}) throw new RangeError("total " + total);\n`;
    writeFileSync(join(directory, "lib/main.js"), getScript(1));
    expect(getExit(runCli(directory, ["lib/main.js"]))).toEqual([0, ""]);
    writeFileSync(join(directory, "lib/main.js"), getScript(2));
    const result = runCli(directory, ["lib/main.js"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "lib/main.js")));
    expect(result.status).toBe(1);
  });

  describe("imports Node's async_hooks as Node does", () => {
    const getModule = (operator: string) =>
      `import { AsyncLocalStorage, AsyncResource as Resource } from "node:async_hooks";\nimport hooks from "async_hooks";\nconst isSame = hooks === process.getBuiltinModule("async_hooks") && hooks.AsyncLocalStorage === AsyncLocalStorage && hooks.AsyncResource === Resource;\nif ((isSame && typeof AsyncLocalStorage === "function") ${operator} true) throw new Error("hooks");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "hooks.mjs"), getModule("!=="));
      expect(runNode(directory, "hooks.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["hooks.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "hooks.mjs"), getModule("==="));
      const result = runCli(directory, ["hooks.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "hooks.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at an import of a name that it doesn't model", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "hooks.mjs"),
        'import { createHook } from "node:async_hooks";\nconsole.log(typeof createHook);\n',
      );
      expect(runNode(directory, "hooks.mjs").status).toBe(0);
      const result = runCli(directory, ["hooks.mjs"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't run Node's async_hooks.createHook, which it doesn't model yet",
      );
    });
  });

  describe("imports a Node module of which it models a part", () => {
    const writeFiles = (files: Record<string, string>) => {
      const directory = copyFixtures("passing");
      for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
      return directory;
    };

    // https://github.com/aidenybai/tla-ts/issues/3662
    it.each([
      [2, 0],
      [1, 12],
    ])("checks a model that doesn't use it, with a limit of %i", (limit, status) => {
      const directory = writeFiles({
        "unused-worker.ts":
          'import * as WorkerThreads from "node:worker_threads";\nexport const hasWorker = () => typeof WorkerThreads.Worker === "function";\n',
        "pure.ts":
          'export { hasWorker } from "./unused-worker.ts";\nexport const nextCount = (n: number): number => (n < 2 ? n + 1 : n);\n',
        "model.tla.ts": `import { nextCount } from "./pure.ts";\nexport let count = 0;\nexport function step() { count = nextCount(count); }\nexport const invariant = () => count <= ${limit};\n`,
      });
      const result = runCli(directory, ["model.tla.ts"]);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain("3 distinct states found");
    });

    const NAMESPACE = 'import * as all from "node:worker_threads";\n';
    const MEMBER = "worker_threads.isMainThread";
    const FIRST_MEMBER = "worker_threads.SHARE_ENV";

    it.each([
      ["typeof", `${NAMESPACE}const answer = typeof all.isMainThread;`, MEMBER],
      ["a computed key", `${NAMESPACE}const answer = all[["is", "MainThread"].join("")];`, MEMBER],
      ["Object.keys", `${NAMESPACE}const answer = Object.keys(all).join();`, FIRST_MEMBER],
      ["a spread", `${NAMESPACE}const answer = { ...all }.isMainThread;`, FIRST_MEMBER],
      ["a rest pattern", `${NAMESPACE}const { Worker, ...answer } = all;`, FIRST_MEMBER],
      [
        "a function that takes the namespace",
        `${NAMESPACE}const read = (value) => value.isMainThread;\nconst answer = read(all);`,
        MEMBER,
      ],
      [
        "a getter that copies the member",
        `${NAMESPACE}const copy = {};\nfor (const key of Object.getOwnPropertyNames(all)) Object.defineProperty(copy, key, { get: () => all[key] });\nconst answer = copy.isMainThread;`,
        MEMBER,
      ],
      ["its default export", `${NAMESPACE}const answer = all.default.isMainThread;`, MEMBER],
      [
        "a default import",
        'import threads from "node:worker_threads";\nconst answer = threads.isMainThread;',
        MEMBER,
      ],
      ["a named import", 'import { isMainThread as answer } from "node:worker_threads";', MEMBER],
      [
        "a namespace that another file exports",
        'import { all } from "./exports.mjs";\nconst answer = all.isMainThread;',
        MEMBER,
      ],
      [
        "a name of every export of another file",
        'import { isMainThread as answer } from "./exports.mjs";',
        MEMBER,
      ],
      [
        "a namespace of node:process",
        'import * as all from "node:process";\nconst answer = all.nextTick;',
        "process.nextTick",
      ],
    ])("stops where %s reads a member that has no model", (_name, text, member) => {
      const directory = writeFiles({
        "exports.mjs":
          'export * from "node:worker_threads";\nexport * as all from "node:worker_threads";\n',
        "read.mjs": `${text}\nlet isKnown = false;\ntry { isKnown = answer !== undefined; } catch {}\nif (isKnown) throw new Error("known");\n`,
      });
      expect(runNode(directory, "read.mjs").status).toBe(1);
      const result = runCli(directory, ["read.mjs"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        `tla-ts can't run Node's ${member}, which it doesn't model yet`,
      );
    });

    // https://github.com/aidenybai/tla-ts/issues/3676
    describe("into a CommonJS file", () => {
      const COPIES = [
        {
          id: "worker_threads",
          modelled: "MessageChannel",
          unmodelled: "isMainThread",
          stop: getUnmodeledStop("worker_threads.isMainThread"),
        },
        {
          id: "http2",
          modelled: "connect",
          unmodelled: "sensitiveHeaders",
          stop: getUnmodeledStop("http2.sensitiveHeaders"),
        },
        {
          id: "process",
          modelled: "exit",
          unmodelled: "binding",
          stop: "tla-ts can't run the host's process, which JS.tla leaves out",
        },
        {
          id: "async_hooks",
          modelled: "AsyncLocalStorage",
          unmodelled: "createHook",
          stop: getUnmodeledStop("async_hooks.createHook"),
        },
      ].flatMap((source) => [
        {
          ...source,
          helper: "esbuild",
          text: `${ESBUILD_0_28_2_HELPERS}var copy = __toESM(require("node:${source.id}"));\n`,
        },
        {
          ...source,
          helper: "TypeScript",
          text: `${TYPESCRIPT_6_0_3_HELPERS}const copy = __importStar(require("node:${source.id}"));\n`,
        },
      ]);

      it.each(COPIES)("copies node:$id with the helper of $helper", (copy) => {
        const directory = writeFiles({
          "copy.cjs": `${copy.text}if (typeof copy.${copy.modelled} !== "function" || typeof copy.default.${copy.modelled} !== "function") throw new Error("copy");\n`,
        });
        expect(getExit(runNode(directory, "copy.cjs"))).toEqual([0, ""]);
        expect(getExit(runCli(directory, ["copy.cjs"]))).toEqual([0, ""]);
      });

      it.each(COPIES)("stops where a copy of node:$id by $helper reads $unmodelled", (copy) => {
        const directory = writeFiles({
          "copy.cjs": `${copy.text}if (copy.${copy.unmodelled}) throw new Error("read");\n`,
        });
        expect(runNode(directory, "copy.cjs").status).toBe(1);
        const result = runCli(directory, ["copy.cjs"]);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(copy.stop);
      });

      it.each([false, true])(
        "describes a member without a model but its value, wrongly: %s",
        (isWrong) => {
          const directory = writeFacts(
            "describe.cjs",
            (check) => `const threads = require("node:worker_threads");
const key = "isMainThread";
const getFacts = (desc) => [Object.keys(desc), Reflect.ownKeys(desc).length, "value" in desc, "get" in desc, "set" in desc, desc.get, desc.writable, desc.enumerable, desc.configurable, Object.hasOwn(desc, "value"), desc.propertyIsEnumerable("value"), desc.__lookupGetter__("value"), desc.__lookupSetter__("value"), Object.isFrozen(desc), Object.isSealed(desc), Object.isExtensible(desc)];
const desc = Object.getOwnPropertyDescriptor(threads, key);
const listed = [];
for (const field in desc) listed.push(field);
const nested = Object.getOwnPropertyDescriptor(desc, "value");
const all = Object.getOwnPropertyDescriptors(threads);
const closed = Object.preventExtensions(Reflect.getOwnPropertyDescriptor(threads, key));
const facts = [
  getFacts(desc), listed, getFacts(nested), getFacts(Reflect.getOwnPropertyDescriptor(threads, key)), getFacts(all[key]), Object.keys(all),
  Object.isFrozen(closed), Object.isSealed(closed), Object.hasOwn(threads, key), threads.propertyIsEnumerable(key), threads.__lookupGetter__(key), threads.__lookupSetter__(key),
  Object.getOwnPropertyDescriptor(threads, "missing"), delete desc.value, Object.keys(desc), desc.value, Object.keys(Object.assign(desc, { value: 2 })), desc.value,
].map(String).join("|");
${check}
`,
            { isWrong },
          );
          const node = getExit(runNode(directory, "describe.cjs"));
          expect(node[0]).toBe(isWrong ? 1 : 0);
          expect(getExit(runCli(directory, ["describe.cjs"]))).toEqual(node);
        },
      );

      it.each([
        ["reads value", "desc.value;"],
        ["takes value out in a pattern", "const { value } = desc;"],
        ["spreads it", "({ ...desc });"],
        ["lists its entries", "Object.entries(desc);"],
        ["lists its values", "Object.values(desc);"],
        ["assigns from it", "Object.assign({}, desc);"],
        ["writes it as JSON", "JSON.stringify(desc);"],
        ["clones it", "structuredClone(desc);"],
        ["inspects it", 'require("node:util").inspect(desc);'],
        ["defines a property with it", "Object.defineProperty({}, key, desc);"],
        ["defines a property with it by Reflect", "Reflect.defineProperty({}, key, desc);"],
        ["creates an object with it", "Object.create(null, { [key]: desc });"],
        ["reads value through a proxy", "new Proxy(desc, {}).value;"],
        ["reads value from an object that inherits it", "Object.create(desc).value;"],
        ["reads value of its descriptor", 'Object.getOwnPropertyDescriptor(desc, "value").value;'],
        ["writes value", "desc.value = 1;"],
        ["writes value by Reflect", 'Reflect.set(desc, "value", 1);'],
        ["redefines value", 'Object.defineProperty(desc, "value", { value: 1 });'],
        ["hides value", 'Object.defineProperty(desc, "value", { enumerable: false });'],
        [
          "defines value as a class field",
          "class Base { constructor() { return desc; } }\nnew (class extends Base { value = 1; })();",
        ],
        ["freezes it", "Object.freeze(desc);"],
        ["seals it", "Object.seal(desc);"],
      ])("stops where a program %s", (_name, use) => {
        const directory = writeFiles({
          "read.cjs": `const key = "isMainThread";\nconst desc = Object.getOwnPropertyDescriptor(require("node:worker_threads"), key);\n${use}\n`,
        });
        expect(runNode(directory, "read.cjs").status).toBe(0);
        const result = runCli(directory, ["read.cjs"]);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(getUnmodeledStop("worker_threads.isMainThread"));
      });

      it("stops where a program defines every property of it on another object", () => {
        const directory = writeFiles({
          "read.cjs":
            'Object.defineProperties({}, Object.getOwnPropertyDescriptors(require("node:worker_threads")));\n',
        });
        expect(runNode(directory, "read.cjs").status).toBe(0);
        const result = runCli(directory, ["read.cjs"]);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(getUnmodeledStop("worker_threads.isInternalThread"));
      });

      it.each(["isFrozen", "isSealed", "freeze", "seal", "preventExtensions"])(
        "stops where a program calls Object.%s on it",
        (method) => {
          const directory = writeFiles({
            "read.cjs": `Object.${method}(require("node:worker_threads"));\n`,
          });
          expect(runNode(directory, "read.cjs").status).toBe(0);
          const result = runCli(directory, ["read.cjs"]);
          expect(result.status).toBe(75);
          expect(result.stdout).toContain(
            "tla-ts can't run Node's worker_threads, which reads or changes the host",
          );
        },
      );

      it("runs where a program prints a description, which needs no value", () => {
        const directory = writeFiles({
          "print.cjs":
            'console.log(Object.getOwnPropertyDescriptor(require("node:worker_threads"), "isMainThread"));\n',
        });
        expect(runNode(directory, "print.cjs").status).toBe(0);
        expect(getExit(runCli(directory, ["print.cjs"]))).toEqual([0, ""]);
      });

      it.each([
        [
          "process",
          false,
          `read("platform").value === process.platform, read("stdout").get() === process.stdout, read("exitCode").get(), read("domain").value, typeof read("argv0").value, typeof read("features").value, read("env").value === process.env, typeof Object.getPrototypeOf(source)`,
        ],
        [
          "async_hooks",
          false,
          `read("AsyncLocalStorage").get() === source.AsyncLocalStorage, source.missing, source.__esModule, source.toString === Object.prototype.toString, Object.getPrototypeOf(source) === Object.prototype`,
        ],
        ["process", true, "source.missing"],
        ["async_hooks", true, "source.missing"],
      ])("describes every member of node:%s, wrongly: %s", (id, isWrong, values) => {
        const directory = writeFacts(
          "describe.cjs",
          (check) => `const source = require("node:${id}");
const read = (key) => Object.getOwnPropertyDescriptor(source, key);
const getFacts = (key) => {
  const desc = read(key);
  return [typeof key, String(key), Object.keys(desc), typeof desc.get, desc.get?.name, desc.get?.length, typeof desc.set, desc.writable, desc.enumerable, desc.configurable].map(String).join(":");
};
const facts = [
  ...Reflect.ownKeys(source).map(getFacts), Object.getOwnPropertyNames(source), Object.keys(source), Object.keys(Object.getOwnPropertyDescriptors(source)),
  ...["on", "env", "createHook", "missing"].map((key) => Object.hasOwn(source, key)), ${values},
].map(String).join("|");
${check}
`,
          isWrong,
        );
        const node = getExit(runNode(directory, "describe.cjs"));
        expect(node[0]).toBe(isWrong ? 1 : 0);
        expect(getExit(runCli(directory, ["describe.cjs"]))).toEqual(node);
      });

      it.each([
        ["process", "binding", ".value", getUnmodeledStop("process.binding")],
        ["process", "pid", ".value = 1", getUnmodeledStop("process.pid")],
        ["process", "report", ".get()", getUnmodeledStop("process.report")],
        [
          "process",
          "features",
          ".value.uv",
          "tla-ts can't run the host's process.features, which JS.tla leaves out",
        ],
        ["async_hooks", "createHook", ".value", getUnmodeledStop("async_hooks.createHook")],
      ])("stops at the description of node:%s's %s with %s", (id, key, use, stop) => {
        const directory = writeFiles({
          "read.cjs": `Object.getOwnPropertyDescriptor(require("node:${id}"), "${key}")${use};\n`,
        });
        expect(runNode(directory, "read.cjs").status).toBe(0);
        const result = runCli(directory, ["read.cjs"]);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(stop);
      });

      it.each([
        ["an ES module", "list.mjs", [], false, 0],
        ["an ES module", "list.mjs", [], true, 1],
        ["a simulation", "list.cjs", ["-simulate", "num=1"], false, 0],
        ["a simulation", "list.cjs", ["-simulate", "num=1"], true, 255],
      ])(
        "lists the global process in %s (%s %j), wrongly: %s",
        (_kind, name, options, isWrong, exit) => {
          const directory = writeFacts(
            name,
            (
              check,
            ) => `const facts = JSON.stringify([Object.keys(process), Object.keys({ ...Object.getOwnPropertyDescriptors(process) })]);
${check}
`,
            isWrong,
          );
          expect(runNode(directory, name).status).toBe(isWrong ? 1 : 0);
          const result = runCli(directory, [...options, name]);
          expect(result.status).toBe(exit);
          expect(`${result.stdout}${result.stderr}`.includes("throw new Error(facts)")).toBe(
            isWrong,
          );
        },
      );

      it.each([false, true])("requires a process that it names nowhere, wrongly: %s", (isWrong) => {
        const directory = writeFiles({
          "read.cjs": `const { platform } = require("node:process");\nif (platform !== "${isWrong ? "none" : process.platform}") throw new Error(platform);\n`,
        });
        const node = getExit(runNode(directory, "read.cjs"));
        expect(node[0]).toBe(isWrong ? 1 : 0);
        expect(getExit(runCli(directory, ["read.cjs"]))).toEqual(node);
      });

      it.each([false, true])(
        "answers in for every name of node:process and node:async_hooks, wrongly: %s",
        (isWrong) => {
          const directory = writeFacts(
            "names.cjs",
            (check) => `const host = require("node:process");
const hooks = require("node:async_hooks");
const others = ["default", "__esModule", "missing", "", "mainModule", "on", "emit", "eventNames", "_events", "constructor", "toString", "__proto__", Symbol.toStringTag, Symbol.iterator, Symbol("kCapture")];
const list = (source) => [...others, ...Reflect.ownKeys(source)].map((key) => [String(key), key in source, Reflect.has(source, key)].join(":"));
const facts = [...list(host), ...list(hooks), "default" in process, "platform" in process].join("|");
${check}
`,
            isWrong,
          );
          const node = getExit(runNode(directory, "names.cjs"));
          expect(node[0]).toBe(isWrong ? 1 : 0);
          expect(getExit(runCli(directory, ["names.cjs"]))).toEqual(node);
        },
      );

      it.each([
        ["process", "platform"],
        ["async_hooks", "AsyncLocalStorage"],
      ])("runs Rollup's helper for a default import of node:%s", (id, key) => {
        const directory = writeFiles({
          "rollup.cjs": `const source = require("node:${id}");
function _interopDefaultCompat (e) { return e && typeof e === 'object' && 'default' in e ? e.default : e; }
const source__default = /*#__PURE__*/_interopDefaultCompat(source);
if (source__default !== source || source__default.${key} === undefined) throw new Error("default");
`,
        });
        expect(getExit(runNode(directory, "rollup.cjs"))).toEqual([0, ""]);
        expect(getExit(runCli(directory, ["rollup.cjs"]))).toEqual([0, ""]);
      });

      const PROCESS_COPY = `${ESBUILD_0_28_2_HELPERS}
const host = __toESM(require("node:process"));
if (host.platform !== process.platform) throw new Error("platform");
`;

      it.each([
        ["reads process.on", 'process.on("exit", () => {});\n', 75],
        ["copies process", PROCESS_COPY, 0],
        [
          "copies process, then reads process.on",
          `${PROCESS_COPY}process.on("exit", () => {});\n`,
          75,
        ],
        ["copies process, then reads on from the copy", `${PROCESS_COPY}host.on;\n`, 75],
        ["finds on in process, then reads it", 'if ("on" in process) process.on;\n', 75],
      ])("stops at process.on, not at a copy, where a program %s", (_name, text, status) => {
        const directory = writeFiles({ "on.cjs": text });
        expect(runNode(directory, "on.cjs").status).toBe(0);
        const result = runCli(directory, ["on.cjs"]);
        expect(result.status).toBe(status);
        expect(
          result.stdout.includes("tla-ts can't run the host's process, which JS.tla leaves out"),
        ).toBe(status === 75);
      });

      it("stops where a program reads a method that process inherits", () => {
        const directory = writeFiles({
          "read.cjs": 'Object.getPrototypeOf(require("node:process")).on;\n',
        });
        expect(runNode(directory, "read.cjs").status).toBe(0);
        const result = runCli(directory, ["read.cjs"]);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(
          "tla-ts can't run the host's process, which JS.tla leaves out",
        );
      });

      it.each([false, true])(
        "runs in a program with every other replaced operator, then reads a member: %s",
        (isRead) => {
          const directory = writeFiles({
            "names.mjs":
              'import * as all from "node:worker_threads";\nexport const isNamed = "isMainThread" in all;\n',
            "copy.cjs": `${ESBUILD_0_28_2_HELPERS}
const threads = __toESM(require("node:worker_threads"));
const host = __toESM(require("node:process"));
const hooks = __toESM(require("node:async_hooks"));
const assert = require("node:assert");
const zlib = require("node:zlib");
const seen = [typeof threads.MessageChannel, typeof host.exit, typeof hooks.AsyncResource];
if (zlib.inflateSync(zlib.deflateSync(Buffer.from("hello hello"))).toString() !== "hello hello") throw new Error("zlib");
try { assert.strictEqual(1, 2); } catch (error) { seen.push(error.code, error.generatedMessage); }
if (new Function("a", "return a + 1")(1) !== 2 || (0, eval)("1 + 1") !== 2) throw new Error("eval");
const plain = Object.defineProperty({}, "a", { get: () => 1, configurable: true });
if (plain.__lookupGetter__("a")() !== 1 || Object.freeze({ b: 1 }).b !== 1) throw new Error("plain");
process.nextTick(() => seen.push("tick"));
const start = performance.now();
if (performance.now() < start) throw new Error("clock");
(async () => {
  const names = await import("./names.mjs");
  await new Promise((resolve) => setTimeout(resolve));
  if (!names.isNamed || seen.join() !== "function,function,function,ERR_ASSERTION,true,tick") throw new Error(seen.join());
  ${isRead ? 'Object.getOwnPropertyDescriptor(require("node:worker_threads"), "threadId").value;' : ""}
})().catch((error) => setTimeout(() => { throw error; }));
`,
          });
          expect(getExit(runNode(directory, "copy.cjs"))).toEqual([0, ""]);
          const result = runCli(directory, ["copy.cjs"]);
          expect(result.status).toBe(isRead ? 75 : 0);
          expect(result.stdout.includes(getUnmodeledStop("worker_threads.threadId"))).toBe(isRead);
        },
      );
    });

    describe.each(["worker_threads", "process", "async_hooks"])("of node:%s", (id) => {
      const getText = (check: string) =>
        `import * as all from "node:${id}";
const names = Object.getOwnPropertyNames(all);
const copy = {};
for (const key of names) Object.defineProperty(copy, key, { get: () => all[key], enumerable: true });
let early;
try { early = later; } catch (error) { early = error.name + error.message; }
let later = 1;
const facts = [names, Reflect.ownKeys(all).length, "isMainThread" in all, "nextTick" in all, "createHook" in all, "missing" in all, all.missing, Object.keys(copy).length, all[Symbol.toStringTag], typeof all.default, early, later].map(String).join("|");
${check}
`;

      it("answers what doesn't read a member as Node does", () => {
        const directory = writeFacts("names.mjs", getText, { isWrong: false });
        expect(getExit(runNode(directory, "names.mjs"))).toEqual([0, ""]);
        expect(getExit(runCli(directory, ["names.mjs"]))).toEqual([0, ""]);
      });

      it("fails another list", () => {
        const directory = writeFacts("names.mjs", getText, { isWrong: true });
        const node = getExit(runNode(directory, "names.mjs"));
        expect(node[0]).toBe(1);
        expect(getExit(runCli(directory, ["names.mjs"]))).toEqual(node);
      });
    });

    it("lists process.mainModule where a CommonJS file is the entry", () => {
      const getRuns = (isListed: boolean) => {
        const directory = writeFiles({
          "names.mjs": `import * as all from "node:process";\nexport const isListed = "mainModule" in all;\n`,
          "entry.cjs": `if (require("./names.mjs").isListed !== ${isListed}) throw new Error("mainModule");\n`,
        });
        return [runNode(directory, "entry.cjs").status, runCli(directory, ["entry.cjs"]).status];
      };
      expect(getRuns(true)).toEqual([0, 0]);
      expect(getRuns(false)).toEqual([1, 1]);
    });

    const STUBS = [
      ["cluster", "fork", "cluster.fork"],
      ["dgram", "createSocket", "dgram.createSocket"],
      ["http2", "connect", "http2.connect"],
      ["inspector", "url", "inspector.url"],
      ["querystring", "parse", "querystring.parse"],
      ["readline", "createInterface", "readline.createInterface"],
      ["readline/promises", "createInterface", "readline/promises.createInterface"],
      ["sea", "isSea", "sea.isSea"],
      ["stream/consumers", "text", "stream/consumers.text"],
      ["stream/web", "ReadableStreamTee", "stream/web.ReadableStreamTee"],
      ["tls", "connect", "tls.connect"],
      ["vm", "runInThisContext", "vm.runInThisContext"],
    ] as const;
    const LISTED = ["assert", "assert/strict", ...STUBS.map((stub) => stub[0])];

    it.each([false, true])(
      "lists the names of the modules that it only loads, wrongly: %s",
      (isWrong) => {
        const directory = writeFacts(
          "loads.mjs",
          (check) =>
            `${LISTED.map((id, index) => `import * as all${index} from "node:${id}";\n`).join("")}const facts = [${LISTED.map((_id, index) => `Object.getOwnPropertyNames(all${index}), typeof all${index}.default`).join(", ")}].map(String).join("|");\n${check}\n`,
          { isWrong },
        );
        const node = getExit(runNode(directory, "loads.mjs"));
        expect(node[0]).toBe(isWrong ? 1 : 0);
        expect(getExit(runCli(directory, ["loads.mjs"]))).toEqual(node);
      },
    );

    it.each(STUBS)("loads node:%s and stops where %s is read", (id, key, member) => {
      const directory = writeFiles({
        "member.mjs": `import { ${key} } from "node:${id}";\nlet isKnown = false;\ntry { isKnown = ${key}.length >= 0; } catch {}\nif (isKnown) throw new Error("known");\n`,
      });
      expect(runNode(directory, "member.mjs").status).toBe(1);
      const result = runCli(directory, ["member.mjs"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(`tla-ts can't run Node's ${member}, which`);
    });

    // https://github.com/aidenybai/tla-ts/issues/3690
    it.each([
      [
        "node:events",
        'import { EventEmitter } from "node:events";\nconst call = (listener) => { new EventEmitter().on("go", listener).emit("go"); };',
      ],
      [
        "node:util",
        'import { inspect } from "node:util";\nconst call = (custom) => { inspect({ [inspect.custom]: custom }); };',
      ],
    ])("stops where a stack is read that runs through %s", (_name, text) => {
      const getRun = (read: string) => {
        const directory = writeFiles({
          "stack.mjs": `${text}\nlet made;\ncall(() => { made = new Error("made"); });\n${read}\n`,
        });
        return [runNode(directory, "stack.mjs"), runCli(directory, ["stack.mjs"])];
      };
      const read = getRun("if (!made.stack.includes(' (node:')) throw new Error('no frame');");
      expect(read[0].status).toBe(0);
      expect(read[1].status).toBe(75);
      expect(read[1].stdout).toContain(
        "tla-ts can't read an error's stack, as it can't tell the frames that Node writes in it",
      );
      const unread = getRun("if (made.message !== 'made') throw new Error('other');");
      expect(unread.map((run) => run.status)).toEqual([0, 0]);
      const thrown = getRun("throw made;");
      expect(getExit(thrown[1])).toEqual(getExit(thrown[0]));
    });

    it("takes node:path/posix, node:path/win32 and node:util/types from their parents", () => {
      const getRuns = (kind: string) => {
        const directory = writeFiles({
          "parts.cjs": `const path = require("node:path");
const types = require("util/types");
const facts = [require("path/posix") === path.posix, require("path/win32") === path.win32, types === require("node:util").types, types.isDate(new Date(0)), types.isDate({}), path.posix.join("a", "..", "b")].join();
if (facts !== "true,true,true,true,false,${kind}") throw new Error(facts);
`,
          "parts.mjs": `import * as posix from "node:path/posix";
import { isDate } from "node:util/types";
const facts = [posix.default === posix.posix, posix.join("a", "..", "b"), isDate(new Date(0))].join();
if (facts !== "true,${kind},true") throw new Error(facts);
`,
        });
        return ["parts.cjs", "parts.mjs"].map((file) => [
          getExit(runNode(directory, file)),
          getExit(runCli(directory, [file])),
        ]);
      };
      for (const [node, cli] of getRuns("b")) {
        expect(node).toEqual([0, ""]);
        expect(cli).toEqual(node);
      }
      for (const [node, cli] of getRuns("c")) {
        expect(node[0]).toBe(1);
        expect(cli).toEqual(node);
      }
    });

    it("loads a package that has the name of a module that needs node:", () => {
      const getRuns = (name: string) => {
        const directory = copyFixtures("passing");
        mkdirSync(join(directory, "node_modules", "sea"), { recursive: true });
        writeFileSync(
          join(directory, "node_modules", "sea", "package.json"),
          '{ "name": "sea", "type": "module", "exports": "./index.js" }\n',
        );
        writeFileSync(
          join(directory, "node_modules", "sea", "index.js"),
          'export const name = "package";\n',
        );
        writeFileSync(
          join(directory, "sea.mjs"),
          `import { name } from "sea";\nif (name !== "${name}") throw new Error(name);\n`,
        );
        return [getExit(runNode(directory, "sea.mjs")), getExit(runCli(directory, ["sea.mjs"]))];
      };
      expect(getRuns("package")).toEqual([
        [0, ""],
        [0, ""],
      ]);
      const [node, cli] = getRuns("module");
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    it("names an import that Node's module lacks", () => {
      const directory = writeFiles({
        "missing.mjs": 'import { missing } from "node:worker_threads";\nconsole.log(missing);\n',
      });
      expect(runNode(directory, "missing.mjs").status).toBe(1);
      const result = runCli(directory, ["missing.mjs"]);
      expect(result.status).toBe(255);
      expect(result.stderr).toContain("tla-ts can't import missing of node:worker_threads");
    });
  });

  describe("models the values of Node's process that each run of the program shares", () => {
    const FACTS = `[process === globalThis.process, env === process.env, argv.length, argv[0] === process.execPath, argv[1], platform, process.arch, cwd(), cwd === process.cwd, cwd.name, cwd.length, "PATH" in env, env.PATH, "TLA_TS_ABSENT" in env, env.TLA_TS_ABSENT, process.version, process.versions.node, Object.getOwnPropertyDescriptor(process.versions, "node").writable, process.stdout.isTTY, process.stdout.columns, process.stderr.isTTY, process.exitCode].map(String).join("|")`;
    const getModule = (check: string) =>
      `import process from "node:process";\nimport { argv, cwd, env, platform } from "process";\nconst facts = ${FACTS};\n${check}\n`;
    const getScript = (check: string) =>
      `const process = require("node:process");\nif (process !== require("process") || process !== globalThis.process.getBuiltinModule("process")) throw new Error("process");\nconst { argv, cwd, env, platform } = process;\nconst facts = ${FACTS};\n${check}\n`;
    describe.each([
      ["an ES module's import", "facts.mjs", getModule],
      ["a CommonJS module's require", "facts.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, { isWrong: false });
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, { isWrong: true });
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    describe("of the names in process.env, in the order that Node lists them", () => {
      const getEnvironment = (check: string) =>
        `const { env } = process;\nconst { PATH, ...rest } = env;\nconst names = Object.keys(env);\nconst getText = (values) => JSON.stringify(values.map((value) => value.length));\nconst facts = [getText(names), getText(Object.values({ ...env })), Object.entries(env).every(([name, value]) => env[name] === value), Reflect.ownKeys(env).join() === names.join(), Object.keys(JSON.parse(JSON.stringify(env))).length === names.length, names.length - Object.keys(rest).length, Object.keys(Object.getOwnPropertyDescriptor(env, "PATH")).join(), Object.values(Object.getOwnPropertyDescriptor(env, "PATH")).slice(1).join(), Object.getOwnPropertyDescriptor(env, "TLA_TS_ABSENT"), Object.getOwnPropertyDescriptor(env, Symbol.iterator), Object.hasOwn(env, "PATH"), Object.hasOwn(env, "toString"), delete env.TLA_TS_ABSENT, Reflect.deleteProperty(env, "toString")].map(String).join("|");\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("environment.cjs", getEnvironment, { isWrong: false });
        expect(runNode(directory, "environment.cjs").status).toBe(0);
        expect(getExit(runCli(directory, ["environment.cjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("environment.cjs", getEnvironment, { isWrong: true });
        const result = runCli(directory, ["environment.cjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "environment.cjs")));
        expect(result.status).toBe(1);
      });

      it("lists the main thread's names, not a worker's copy of them", () => {
        const directory = copyFixtures("passing");
        const environment = { ZED: "", HOME: directory, A: "", PATH: process.env.PATH, MODE: "" };
        const order = "ZED,HOME,A,PATH,MODE";
        writeFileSync(
          join(directory, "environment.cjs"),
          `const names = Object.keys(process.env).join();\nif (names !== "${order}") throw new Error(names);\n`,
        );
        const run = (args: string[]) =>
          spawnSync(process.execPath, args, { cwd: directory, encoding: "utf8", env: environment });
        expect(run(["environment.cjs"]).status).toBe(0);
        expect(getExit(run([DIST_CLI, "environment.cjs"]))).toEqual([0, ""]);
      });

      it.each([
        ["a write", "process.env.TLA_TS_ABSENT = 1;"],
        ["a delete of a variable that is set", "delete process.env.PATH;"],
        ["a for-in loop", "for (const name in process.env) globalThis.name = name;"],
      ])("stops at %s", (_name, source) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "environment.cjs"), `${source}\n`);
        expect(runNode(directory, "environment.cjs").status).toBe(0);
        const result = runCli(directory, ["environment.cjs"]);
        expect([0, 1]).not.toContain(result.status);
        expect(result.stdout).toContain(
          "tla-ts can't run the host's process.env, which JS.tla leaves out",
        );
      });
    });

    describe("of process.stdin, which Node gives a program whose standard input isn't a terminal", () => {
      const getStdin = (check: string) =>
        `import { stdin } from "node:process";\nconst facts = [stdin === process.stdin, process.stdin.isTTY, process.stdin.columns].map(String).join("|");\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("stdin.mjs", getStdin, { isWrong: false });
        expect(runNode(directory, "stdin.mjs").status).toBe(0);
        expect(getExit(runCli(directory, ["stdin.mjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("stdin.mjs", getStdin, { isWrong: true });
        const result = runCli(directory, ["stdin.mjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "stdin.mjs")));
        expect(result.status).toBe(1);
      });

      it("stops where the program reads the input", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "stdin.mjs"), 'process.stdin.on("data", () => {});\n');
        const result = runCli(directory, ["stdin.mjs"]);
        expect([0, 1]).not.toContain(result.status);
        expect(result.stdout).toContain(
          "tla-ts can't run the host's process.stdin, which JS.tla leaves out",
        );
      });
    });

    it("keeps the process in the state of a model of a module's exports", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "platform.ts"),
        'import process from "node:process";\nexport const isPlatform = (name: "linux" | "darwin"): boolean => process.platform === name;\n',
      );
      expect(runNode(directory, "platform.ts").status).toBe(0);
      const result = runCli(directory, ["platform.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it.each(["pid", "uptime", "memoryUsage"])(
      "stops at a read of process.%s, which differs from run to run",
      (name) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "read.mjs"), `const read = process.${name};\n`);
        expect(runNode(directory, "read.mjs").status).toBe(0);
        const result = runCli(directory, ["read.mjs"]);
        expect([0, 1]).not.toContain(result.status);
        expect(result.stdout + result.stderr).toContain(
          `tla-ts can't read process.${name}, whose value differs from run to run`,
        );
      },
    );

    describe("reads undefined from a key that Node's process lacks, as Effect's pretty logger reads isBun", () => {
      const getText = (check: string) =>
        `Object.prototype.marked = 1;\nconst facts = [globalThis.process?.isBun, process.marked].map(String).join("|");\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("absent.mjs", getText, { isWrong: false });
        expect(runNode(directory, "absent.mjs").status).toBe(0);
        expect(getExit(runCli(directory, ["absent.mjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("absent.mjs", getText, { isWrong: true });
        const result = runCli(directory, ["absent.mjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "absent.mjs")));
        expect(result.status).toBe(1);
      });
    });

    it("stops at process.mainModule, which Node defines where a CommonJS module is the entry", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "main.cjs"),
        'if (process.mainModule === undefined) throw new Error("mainModule");\n',
      );
      expect(runNode(directory, "main.cjs").status).toBe(0);
      const result = runCli(directory, ["main.cjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run the host's process, which JS.tla leaves out",
      );
    });
  });

  describe("runs Node's own path module", () => {
    const FACTS = `[path.join("a", "b/../c", "./d"), path.join("/x/", ".."), path.resolve("q"), path.sep, path.delimiter, path.dirname("/a/b/c.txt"), path.basename("/a/b/c.txt", ".txt"), path.extname("x.tar.gz"), path.relative("/a/b/c", "/a/d"), path.normalize("a//b/./c/.."), path.isAbsolute("x"), JSON.stringify(path.parse("/home/u/f.txt")), path.format({ dir: "/d", name: "n", ext: "e" }), path.posix === path, path.join.name, path.join.length, path.format.name, path.win32.join("a", "b"), path.win32.resolve("C:\\\\x", "..\\\\y"), path.toNamespacedPath("/x"), path.join.toString(), path._makeLong === path.toNamespacedPath].map(String).join("|")`;
    const getModule = (check: string) =>
      `import path, { join, sep } from "node:path";\nimport * as namespace from "path";\nif (join !== path.join || sep !== path.sep || namespace.default !== path) throw new Error("path");\nconst facts = ${FACTS} + "|" + Object.keys(namespace).join();\n${check}\n`;
    const getScript = (check: string) =>
      `const path = require("path");\nif (path !== require("node:path")) throw new Error("path");\nconst facts = ${FACTS};\n${check}\n`;

    describe.each([
      ["an ES module's import", "path.mjs", getModule],
      ["a CommonJS module's require", "path.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, { isWrong: false });
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, { isWrong: true });
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it("stops at an argument that Node rejects", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "join.mjs"),
        'import path from "node:path";\npath.join("a", 1);\n',
      );
      expect(runNode(directory, "join.mjs").stderr).toContain("ERR_INVALID_ARG_TYPE");
      const result = runCli(directory, ["join.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run a function of Node's built-in module on an argument that Node rejects",
      );
    });
  });

  describe("runs Node's own events module", () => {
    const FACTS = `(() => {
  const seen = [];
  class Bus extends EventEmitter {}
  const bus = new Bus();
  const add = (a, b) => seen.push(a + b);
  bus.on("x", add);
  bus.prependListener("x", () => seen.push("first"));
  bus.once("x", () => seen.push("once"));
  seen.push(bus.emit("x", 1, 2), bus.emit("x", 3, 4), bus.emit("y"), bus.listenerCount("x"));
  bus.off("x", add);
  bus.on("error", (error) => seen.push(error.message));
  bus.emit("error", new Error("boom"));
  seen.push(bus.eventNames().join(), bus.rawListeners("x").length, bus.getMaxListeners(), Object.keys(bus).join());
  bus.removeAllListeners();
  seen.push(bus.eventNames().length, EventEmitter.defaultMaxListeners, typeof EventEmitter.once, bus instanceof EventEmitter);
  return seen.map(String).join("|");
})()`;
    const getModule = (check: string) =>
      `import events, { EventEmitter } from "node:events";\nimport * as namespace from "events";\nif (EventEmitter !== events || namespace.default !== events) throw new Error("events");\nconst facts = ${FACTS} + "|" + Object.keys(namespace).join();\n${check}\n`;
    const getScript = (check: string) =>
      `const EventEmitter = require("events");\nif (EventEmitter !== require("node:events").EventEmitter) throw new Error("events");\nconst facts = ${FACTS};\n${check}\n`;

    describe.each([
      ["an ES module's import", "events.mjs", getModule],
      ["a CommonJS module's require", "events.cjs", getScript],
    ])("of %s", (_name, file, getText) => {
      it("agrees with Node", () => {
        const directory = writeFacts(file, getText, { isWrong: false });
        expect(runNode(directory, file).status).toBe(0);
        expect(getExit(runCli(directory, [file]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts(file, getText, { isWrong: true });
        const result = runCli(directory, [file]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
        expect(result.status).toBe(1);
      });
    });

    it("stops at an 'error' event that no listener handles", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "error.mjs"),
        'import { EventEmitter } from "node:events";\nnew EventEmitter().emit("error", new Error("boom"));\n',
      );
      expect(runNode(directory, "error.mjs").stderr).toContain("Error: boom");
      const result = runCli(directory, ["error.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run this part of Node's built-in module, which reads Node's internals",
      );
    });
  });

  describe("requires Node's async_hooks as Node does", () => {
    const getScript = (operator: string) =>
      `const first = require("node:async_hooks");\nconst second = process.getBuiltinModule("async_hooks");\nif ((first === second && first === require("async_hooks")) ${operator} true) throw new Error("hooks");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "hooks.cjs"), getScript("!=="));
      expect(runNode(directory, "hooks.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["hooks.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "hooks.cjs"), getScript("==="));
      const result = runCli(directory, ["hooks.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "hooks.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("gives no module for the name of the DOM model without React components", () => {
    const getScript = (expected: string) =>
      `let isRun = false;\nPromise.resolve().then(() => { isRun = true; });\nconst found = [[], ["node"], ["window"], ["jobs"]].map((args) => process.getBuiltinModule("tla-ts:dom", ...args));\nif (found.length !== 4 || found.some((value) => value !== ${expected}) || isRun) throw new Error("dom");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dom.cjs"), getScript("undefined"));
      expect(runNode(directory, "dom.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["dom.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dom.cjs"), getScript("null"));
      const result = runCli(directory, ["dom.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "dom.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("requires Node's util as Node does", () => {
    const getScript = (length: number) =>
      `const util = require("util");\nif (util !== require("node:util") || util.TextEncoder !== TextEncoder) throw new Error("util");\nif (new util.TextEncoder().encode("ab").length !== ${length}) throw new Error("length");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "util.cjs"), getScript(2));
      expect(runNode(directory, "util.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["util.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "util.cjs"), getScript(3));
      const result = runCli(directory, ["util.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "util.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("styles text for a stream as Node's styleText does", () => {
    const COLOR_NAMES = [
      "CI",
      "COLORTERM",
      "FORCE_COLOR",
      "NODE_DISABLE_COLORS",
      "NO_COLOR",
      "TERM",
    ];
    const getEnvironment = (settings: Record<string, string>) => ({
      ...Object.fromEntries(
        Object.entries(process.env).filter((entry) => !COLOR_NAMES.includes(entry[0])),
      ),
      ...settings,
    });
    const STREAMS = `import { styleText } from "node:util";
const terminal = { isTTY: true, on() {}, write() {} };
const streams = [process.stdout, process.stderr, process.stdin, terminal, { ...terminal, isTTY: false }, { ...terminal, getColorDepth: () => 1 }, { ...terminal, getColorDepth: () => 4 }, { getWriter() {}, abort() {}, isTTY: true }, { pipeThrough() {}, getReader() {}, cancel() {} }];
const styled = [styleText("red", "a"), ...streams.map((stream) => styleText(["red", "#abc"], "a", { stream }))];
const found = styled.map((text) => text.length).join();
`;

    it.each([
      [{}, "1,1,1,1,35,1,1,35,35,1"],
      [{ FORCE_COLOR: "1" }, "11,35,35,35,35,35,35,35,35,35"],
      [{ FORCE_COLOR: "0" }, "1,1,1,1,1,1,1,1,1,1"],
      [{ NO_COLOR: "1" }, "1,1,1,1,35,1,1,35,35,1"],
    ])("on pipes with %o", (settings, expected) => {
      const directory = copyFixtures("passing");
      const run = (args: string[], wanted: string) => {
        writeFileSync(
          join(directory, "style.mjs"),
          `${STREAMS}if (found !== "${wanted}") throw new Error(found);\n`,
        );
        return spawnSync(process.execPath, [...args, "style.mjs"], {
          cwd: directory,
          encoding: "utf8",
          env: getEnvironment(settings),
        }).status;
      };
      expect([run([], expected), run([DIST_CLI], expected)]).toEqual([0, 0]);
      expect(run([DIST_CLI], "")).toBe(1);
    });

    it.runIf(process.platform === "linux").each([
      [{ TERM: "xterm-256color" }, "true,true,true"],
      [{ TERM: "dumb" }, "false,false,true"],
      [{ TERM: "xterm", NO_COLOR: "1" }, "false,false,true"],
      [{ TERM: "dumb", FORCE_COLOR: "2" }, "true,true,true"],
    ])("on a terminal with %o", (settings, expected) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "style.mjs"),
        `import { styleText } from "node:util";
const found = ["stdout", "stderr", "stdin"].map((name) => styleText("red", "a", { stream: process[name] }) !== "a").join();
if (found !== "${expected}") throw new Error(found);
`,
      );
      const run = (args: string[]) =>
        spawnSync(
          "script",
          ["-qec", [process.execPath, ...args, "style.mjs"].join(" "), "/dev/null"],
          { cwd: directory, encoding: "utf8", env: getEnvironment(settings) },
        ).status;
      expect([run([]), run([DIST_CLI])]).toEqual([0, 0]);
    });

    it("stops where Node warns that FORCE_COLOR wins over NO_COLOR", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "style.mjs"), STREAMS);
      const result = spawnSync(process.execPath, [DIST_CLI, "style.mjs"], {
        cwd: directory,
        encoding: "utf8",
        env: getEnvironment({ FORCE_COLOR: "1", NO_COLOR: "1" }),
      });
      expect(result.stdout).toContain("tla-ts can't run Node's process.emitWarning");
      expect(result.status).toBe(75);
    });

    it("checks an invariant that styles text", () => {
      const directory = copyFixtures("passing");
      const getModel = (limit: number) => `import { styleText } from "node:util";
let count = 0;
export const add = () => { count = (count + 1) % 3; };
export const isSmall = () => styleText("red", String(count)).includes("${limit}") === false;
`;
      const run = (limit: number) => {
        writeFileSync(join(directory, "count.ts"), getModel(limit));
        return spawnSync(process.execPath, [DIST_CLI, "count.ts"], {
          cwd: directory,
          encoding: "utf8",
          env: getEnvironment({ FORCE_COLOR: "0" }),
        });
      };
      const passing = run(3);
      expect(passing.stdout).toContain("3 distinct states found");
      expect(passing.status).toBe(0);
      expect(run(2).stdout).toContain("Invariant isSmall is violated.");
    });
  });

  describe("reads NODE_DEBUG for util.debuglog as Node does", () => {
    const runLogger = (sections: string | undefined, use: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "logger.mjs"),
        `import { debuglog } from "node:util";\nconst logger = debuglog("one");\n${use}\n`,
      );
      const run = (args: string[]) =>
        spawnSync(process.execPath, [...args, "logger.mjs"], {
          cwd: directory,
          encoding: "utf8",
          env: { ...process.env, NODE_DEBUG: sections },
        });
      return { checked: run([DIST_CLI]), node: run([]) };
    };

    it.each([
      [undefined, false],
      ["one", true],
      ["ONE,two", true],
      ["o*", true],
      ["on", false],
      ["o.e", false],
    ])("with %s", (sections, isEnabled) => {
      const matching = runLogger(sections, `if (logger.enabled !== ${isEnabled}) throw 1;`);
      expect([matching.node.status, matching.checked.status]).toEqual([0, 0]);
      const other = runLogger(sections, `if (logger.enabled === ${isEnabled}) throw 1;`);
      expect([other.node.status, other.checked.status]).toEqual([1, 1]);
    });

    it("stops where Node writes the process's id", () => {
      const written = runLogger("one", 'logger("text");');
      expect(written.node.stderr).toMatch(/^ONE \d+: text\n$/);
      expect(written.checked.stdout).toContain(
        "tla-ts can't read process.pid, whose value differs",
      );
      expect(written.checked.status).toBe(75);
    });
  });

  it("checks an invariant that logs with util.debuglog", () => {
    const directory = copyFixtures("passing");
    const getModel = (limit: number) => `import { debuglog } from "node:util";
const debug = debuglog("count");
let count = 0;
export const add = () => { debug("add %d", count); count = (count + 1) % 3; };
export const isSmall = () => { debug("read"); return count < ${limit}; };
`;
    writeFileSync(join(directory, "count.ts"), getModel(3));
    const passing = runCli(directory, ["count.ts"]);
    expect(passing.stdout).toContain("3 distinct states found");
    expect(passing.status).toBe(0);
    writeFileSync(join(directory, "count.ts"), getModel(2));
    expect(runCli(directory, ["count.ts"]).stdout).toContain("Invariant isSmall is violated.");
  });

  describe("imports Node's util as Node does", () => {
    const getModule = (length: number) =>
      `import util, { TextEncoder as Encoder } from "node:util";\nif (util !== process.getBuiltinModule("util") || Encoder !== TextEncoder) throw new Error("util");\nif (new util.TextEncoder().encode("ab").length !== ${length}) throw new Error("length");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "util.mjs"), getModule(2));
      expect(runNode(directory, "util.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["util.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "util.mjs"), getModule(3));
      const result = runCli(directory, ["util.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "util.mjs")));
      expect(result.status).toBe(1);
    });

    it("fails as Node does where an import of a name that it doesn't model precedes a file that isn't there", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "missing.mjs"),
        'import { promisify } from "node:util";\nimport "./absent.mjs";\nconsole.log(promisify);\n',
      );
      const node = runNode(directory, "missing.mjs");
      expect(node.stderr).toContain("ERR_MODULE_NOT_FOUND");
      expect(getExit(runCli(directory, ["missing.mjs"]))).toEqual(getExit(node));
    });

    it("stops where a program uses a name that it doesn't model", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "parse.mjs"),
        'import { parseArgs } from "node:util";\nconsole.log(parseArgs({ args: [] }));\n',
      );
      expect(runNode(directory, "parse.mjs").status).toBe(0);
      const result = runCli(directory, ["parse.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run Node's util.parseArgs, which it doesn't model yet",
      );
    });
  });

  describe("runs Node's own stripVTControlCharacters for an import of it from node:util", () => {
    const getModule = (check: string) =>
      `import { stripVTControlCharacters } from "node:util";\nconst facts = [stripVTControlCharacters("\\u001B[31mred\\u001B[39m"), stripVTControlCharacters("plain"), stripVTControlCharacters("\\u001B]8;;http://x\\u0007link\\u001B]8;;\\u0007"), stripVTControlCharacters("\\u009B1;2mbold"), stripVTControlCharacters.name, stripVTControlCharacters.length].join("|");\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("strip.mjs", getModule, { isWrong: false });
      expect(runNode(directory, "strip.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["strip.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("strip.mjs", getModule, { isWrong: true });
      const result = runCli(directory, ["strip.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "strip.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at an argument that Node rejects", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "strip.mjs"),
        'import { stripVTControlCharacters } from "node:util";\nstripVTControlCharacters(1);\n',
      );
      expect(runNode(directory, "strip.mjs").stderr).toContain("ERR_INVALID_ARG_TYPE");
      const result = runCli(directory, ["strip.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run a function of Node's built-in module on an argument that Node rejects",
      );
    });
  });

  describe("imports Node's modules that read the host", () => {
    const getModule = (check: string) =>
      `import fs, { readFileSync, promises } from "node:fs";\nimport * as fsp from "node:fs/promises";\nimport { performance } from "node:perf_hooks";\nimport os from "os";\nimport { Worker } from "node:worker_threads";\nimport { spawn } from "node:child_process";\nconst facts = [typeof readFileSync, typeof fs, promises === fsp.default, fs.readFileSync === readFileSync, performance === globalThis.performance, typeof os.platform, fs.lchmod === undefined, typeof Worker, fsp.readFile === promises.readFile, typeof spawn].join();\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("host.mjs", getModule, { isWrong: false });
      expect(runNode(directory, "host.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["host.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("host.mjs", getModule, { isWrong: true });
      const result = runCli(directory, ["host.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "host.mjs")));
      expect(result.status).toBe(1);
    });

    it("leaves out the names that an import of them takes only as types, as Node does", () => {
      const getTyped = (check: string) =>
        `import { readFile, type FileHandle } from "node:fs/promises";\nconst handle: FileHandle | undefined = undefined;\nconst facts = [typeof readFile, handle].join();\n${check}\n`;
      const directory = writeFacts("types.mts", getTyped, { isWrong: false });
      expect(runNode(directory, "types.mts").status).toBe(0);
      expect(getExit(runCli(directory, ["types.mts"]))).toEqual([0, ""]);
      const wrong = writeFacts("types.mts", getTyped, { isWrong: true });
      expect(getExit(runCli(wrong, ["types.mts"]))).toEqual(getExit(runNode(wrong, "types.mts")));
      expect(runCli(wrong, ["types.mts"]).status).toBe(1);
    });

    it("imports the constants of a module that reads the host, as Node does", () => {
      const getConstants = (check: string) =>
        `import { EOL, devNull } from "node:os";\nimport * as dns from "node:dns";\nconst facts = [JSON.stringify(EOL), devNull, dns.NODATA, Object.keys(dns).length].join();\n${check}\n`;
      const directory = writeFacts("constants.mjs", getConstants, { isWrong: false });
      expect(runNode(directory, "constants.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["constants.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("constants.mjs", getConstants, { isWrong: true });
      const result = runCli(wrong, ["constants.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(wrong, "constants.mjs")));
      expect(result.status).toBe(1);
    });

    it("imports node:module, whose exports are a function, and node:tty, as Node does", () => {
      const getModules = (check: string) =>
        `import Module, { createRequire, builtinModules } from "node:module";\nimport { isatty } from "node:tty";\nconst facts = [typeof Module, typeof createRequire, Array.isArray(builtinModules), typeof isatty].join();\n${check}\n`;
      const directory = writeFacts("modules.mjs", getModules, { isWrong: false });
      expect(runNode(directory, "modules.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["modules.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("modules.mjs", getModules, { isWrong: true });
      const result = runCli(wrong, ["modules.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(wrong, "modules.mjs")));
      expect(result.status).toBe(1);
    });

    describe("answers isatty for the standard streams", () => {
      const getTerminals = (check: string) =>
        `const tty = require("tty");\nconst facts = [0, 1, 2, NaN, -1, 1.5, "1", undefined, 2 ** 31, -0].map(tty.isatty).concat(tty.isatty.name, tty.isatty.length, process.stdin.fd, process.stdout.fd, process.stderr.fd).join();\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("terminals.cjs", getTerminals, { isWrong: false });
        expect(runNode(directory, "terminals.cjs").status).toBe(0);
        expect(getExit(runCli(directory, ["terminals.cjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("terminals.cjs", getTerminals, { isWrong: true });
        const result = runCli(directory, ["terminals.cjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "terminals.cjs")));
        expect(result.status).toBe(1);
      });

      it("stops at another descriptor", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "terminals.cjs"), 'require("tty").isatty(3);\n');
        expect(runNode(directory, "terminals.cjs").status).toBe(0);
        const result = runCli(directory, ["terminals.cjs"]);
        expect([0, 1]).not.toContain(result.status);
        expect(result.stdout).toContain(
          "tla-ts can't run Node's tty.isatty, which reads or changes the host",
        );
      });
    });

    it("imports node:v8, node:url and node:zlib, as Node does", () => {
      const getModules = (check: string) =>
        `import v8, { getHeapStatistics } from "node:v8";\nimport { URL, fileURLToPath } from "node:url";\nimport * as zlib from "node:zlib";\nconst facts = [typeof v8, typeof getHeapStatistics, URL === globalThis.URL, typeof fileURLToPath, typeof zlib.gzipSync, typeof zlib.constants].join();\n${check}\n`;
      const directory = writeFacts("modules.mjs", getModules, { isWrong: false });
      expect(runNode(directory, "modules.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["modules.mjs"]))).toEqual([0, ""]);
      const wrong = writeFacts("modules.mjs", getModules, { isWrong: true });
      const result = runCli(wrong, ["modules.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(wrong, "modules.mjs")));
      expect(result.status).toBe(1);
    });

    describe("runs crypto from Node 26.11.0, whose files it loads", () => {
      const run = (version: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "hashed.cjs"),
          `let crypto;\ntry {\n  crypto = require("crypto");\n} catch {}\nconst digest = crypto === undefined ? "none" : crypto.createHash("md5").update("abc").digest("hex");\nexports.isHashed = () => digest === "900150983cd24fb0d6963f7d28e17f72";\n`,
        );
        const versions = `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "${version}" } })`;
        return spawnSync(
          process.execPath,
          [
            "--import",
            `data:text/javascript,${encodeURIComponent(versions)}`,
            DIST_CLI,
            "hashed.cjs",
          ],
          { cwd: directory, encoding: "utf8" },
        );
      };

      it("hashes on 26.11.0", () => {
        const result = run("26.11.0");
        expect([result.status, result.stderr]).toEqual([0, ""]);
      });

      it("stops by name on 26.10.0", () => {
        const result = run("26.10.0");
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(
          "tla-ts can't run Node's crypto.createHash, which it doesn't model yet",
        );
      });
    });

    describe("runs zlib as the Node that runs the check does", () => {
      const run = (setup: string, program: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "packed.cjs"),
          `const zlib = require("zlib");\n${program}\nexports.isPacked = () => packed === "789c4b4c4a0600024d0127";\n`,
        );
        return spawnSync(
          process.execPath,
          ["--import", `data:text/javascript,${encodeURIComponent(setup)}`, DIST_CLI, "packed.cjs"],
          { cwd: directory, encoding: "utf8" },
        );
      };
      const setVersion = (version: string) =>
        `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "${version}" } })`;
      const deflate = `const packed = zlib.deflateSync("abc").toString("hex");`;
      const reset = `zlib.createUnzip().reset();\n${deflate}`;

      it.each([
        ["26.0.0", deflate],
        ["26.14.0", reset],
      ])("runs on %s", (version, program) => {
        const result = run(setVersion(version), program);
        expect([result.status, result.stderr]).toEqual([0, ""]);
      });

      it("stops at reset on 26.13.1 and says which release to use", () => {
        const result = run(setVersion("26.13.1"), reset);
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(
          "tla-ts can't run Node's zlib reset, which it doesn't model yet (use Node 26.14 or later)",
        );
      });

      it("stops by name on a Node built on the system's zlib", () => {
        const result = run(
          `Object.defineProperty(process, "config", { value: { variables: { ...process.config.variables, node_shared_zlib: true } } })`,
          deflate,
        );
        expect(result.status).toBe(75);
        expect(result.stdout).toContain(
          "tla-ts can't run Node's zlib.deflateSync, which it doesn't model yet",
        );
      });
    });

    describe("loads the ports of crypto and zlib only for a program that uses them", () => {
      const run = (digest: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "digest.cjs"),
          `const digest = ${digest};\nexports.isDigest = () => digest === "900150983cd24fb0d6963f7d28e17f72";\n`,
        );
        const hooks = `import { writeSync } from "node:fs";
import { registerHooks } from "node:module";
registerHooks({
  load: (url, context, nextLoad) => {
    const loaded = nextLoad(url, context);
    if (String(loaded.source).includes("const SHA2_HIGH")) writeSync(2, "crypto");
    if (String(loaded.source).includes("altered version of zlib")) writeSync(2, "zlib");
    if (String(loaded.source).includes("altered version of brotli")) writeSync(2, "brotli");
    return loaded;
  },
});`;
        const result = spawnSync(
          process.execPath,
          ["--import", `data:text/javascript,${encodeURIComponent(hooks)}`, DIST_CLI, "digest.cjs"],
          { cwd: directory, encoding: "utf8" },
        );
        return [result.status, result.stderr];
      };

      it("loads zlib to compress", () => {
        expect(
          run(
            'require("zlib").inflateSync(require("zlib").deflateSync("900150983cd24fb0d6963f7d28e17f72")).toString()',
          ),
        ).toEqual([0, "zlib"]);
      });

      it("loads zlib and its Brotli decoder to decompress Brotli", () => {
        expect(
          run(
            'require("zlib").brotliDecompressSync(Buffer.from("Gx8A+EWPeb6DzL63pGSBKBpYAXagjjeeezGliqX9jUsH", "base64")).toString()',
          ),
        ).toEqual([0, "zlibbrotli"]);
      });

      it("loads crypto to hash", () => {
        expect(run('require("crypto").createHash("md5").update("abc").digest("hex")')).toEqual([
          0,
          "crypto",
        ]);
      });

      it("loads neither for a program without them", () => {
        expect(run('"900150983cd24fb0d6963f7d28e17f72"')).toEqual([0, ""]);
      });
    });

    describe("checks on a Node without Intl.DurationFormat, such as Node 22", () => {
      const run = (expression: string, expected: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "main.mjs"),
          `const text = String(${expression});\nif (text !== ${JSON.stringify(expected)}) throw new Error(text);\n`,
        );
        return spawnSync(
          process.execPath,
          ["--import", "data:text/javascript,delete%20Intl.DurationFormat", DIST_CLI, "main.mjs"],
          { cwd: directory, encoding: "utf8" },
        );
      };

      it.each([
        ['Buffer.from("a").length', "1"],
        ['Intl.NumberFormat("de").format(1.5)', "1,5"],
        ['"i".toLocaleUpperCase("tr")', "İ"],
        ['typeof Intl === "object" || new Intl.DurationFormat("en")', "true"],
      ])("runs %s", (expression, expected) => {
        const result = run(expression, expected);
        expect([result.status, result.stderr]).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        expect(run('Intl.NumberFormat("de").format(1.5)', "1.5").status).toBe(1);
      });
    });

    describe("extends a class of node:stream as inferno-server does", () => {
      const getStream = (check: string) =>
        `import stream, { Readable, Stream } from "stream";\nimport { pipeline } from "node:stream/promises";\nclass RenderQueueStream extends Readable {\n  constructor() {\n    super();\n    this.collector = [Infinity];\n  }\n  _read() {}\n}\nconst facts = [typeof Readable, Object.getPrototypeOf(RenderQueueStream) === Readable, Object.getPrototypeOf(RenderQueueStream.prototype) === Readable.prototype, Stream === stream, stream.promises.pipeline === pipeline, typeof RenderQueueStream.prototype._read].join();\n${check}\n`;
      const getRequired = (check: string) =>
        `var stream = require("stream");\nclass RenderStream extends stream.Readable {\n  _read() {}\n}\nconst facts = [typeof stream, stream === require("node:stream"), stream.Stream === stream, Object.getPrototypeOf(RenderStream.prototype) === stream.Readable.prototype].join();\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("stream.mjs", getStream, { isWrong: false });
        expect(runNode(directory, "stream.mjs").status).toBe(0);
        expect(getExit(runCli(directory, ["stream.mjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("stream.mjs", getStream, { isWrong: true });
        const result = runCli(directory, ["stream.mjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "stream.mjs")));
        expect(result.status).toBe(1);
      });

      it("agrees with Node where a program makes one and reads its methods", () => {
        const getMade = (check: string) =>
          `import { Readable } from "node:stream";\nclass RenderStream extends Readable {}\nconst stream = new RenderStream();\nconst facts = [stream instanceof Readable, stream.readable, stream.push === RenderStream.prototype.push, typeof RenderStream.prototype.push].join();\n${check}\n`;
        const directory = writeFacts("stream.mjs", getMade, { isWrong: false });
        expect(runNode(directory, "stream.mjs").status).toBe(0);
        expect(getExit(runCli(directory, ["stream.mjs"]))).toEqual([0, ""]);
        const wrong = writeFacts("stream.mjs", getMade, { isWrong: true });
        const result = runCli(wrong, ["stream.mjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(wrong, "stream.mjs")));
        expect(result.status).toBe(1);
      });

      it("agrees with Node where a CommonJS module requires it", () => {
        const directory = writeFacts("stream.cjs", getRequired, { isWrong: false });
        expect(runNode(directory, "stream.cjs").status).toBe(0);
        expect(getExit(runCli(directory, ["stream.cjs"]))).toEqual([0, ""]);
        const wrong = writeFacts("stream.cjs", getRequired, { isWrong: true });
        const result = runCli(wrong, ["stream.cjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(wrong, "stream.cjs")));
        expect(result.status).toBe(1);
      });
    });

    it.each([
      ["<= count", 0],
      ["< 3", 12],
    ])("checks a package that Rollup built with http (%s)", (bound, status) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "lib.cjs"),
        `const load = (module) => (module && typeof module === "object" && "default" in module ? module.default : module);
const http = load(require("http"));
exports.show = String;
exports.send = (url) => http.request(url);
`,
      );
      writeFileSync(
        join(directory, "a.ts"),
        `import { show } from "./lib.cjs";
let count = 0;
let text = "";
export const add = (): void => { if (count < 3) count += 1; };
export const print = (): void => { text = show(count); };
export const isRight = (): boolean => Number(text) ${bound};
`,
      );
      expect(runCli(directory, ["a.ts"]).status).toBe(status);
    });

    it.each([
      [
        'import { getHeapStatistics } from "node:v8";\ngetHeapStatistics();\n',
        "tla-ts can't run Node's v8.getHeapStatistics, which reads or changes the host",
      ],
      [
        'import { fileURLToPathBuffer } from "node:url";\nfileURLToPathBuffer("file:///a");\n',
        "tla-ts can't run Node's url.fileURLToPathBuffer, which it doesn't model yet",
      ],
      [
        'import { zstdCompressSync } from "node:zlib";\nzstdCompressSync("a");\n',
        "tla-ts can't run Node's zlib.ZstdCompress, which it doesn't model yet",
      ],
    ])("stops where a program runs %s", (source, stop) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "run.mjs"), source);
      expect(runNode(directory, "run.mjs").status).toBe(0);
      const result = runCli(directory, ["run.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(stop);
    });

    it.each([
      ["import type", 'import type { TracingChannel } from "node:diagnostics_channel";'],
      ["export type", 'export type { TracingChannel } from "node:diagnostics_channel";'],
      ["import type of every export", 'import type * as inner from "node:process";'],
    ])("skips an %s after an import of the same module, as Node does", (_name, statement) => {
      const getRuns = (kinds: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "inner.mts"),
          `import { channel } from "node:diagnostics_channel";\nimport { env } from "node:process";\n${statement}\nexport const kinds = [typeof channel, typeof env].join();\n`,
        );
        writeFileSync(
          join(directory, "outer.mts"),
          `import { kinds } from "./inner.mts";\nif (kinds !== ${JSON.stringify(kinds)}) throw new Error(kinds);\n`,
        );
        return [
          getExit(runNode(directory, "outer.mts")),
          getExit(runCli(directory, ["outer.mts"])),
        ];
      };
      const [node, cli] = getRuns("function,object");
      expect(node).toEqual([0, ""]);
      expect(cli).toEqual(node);
      const [wrongNode, wrongCli] = getRuns("other");
      expect(wrongNode[0]).toBe(1);
      expect(wrongCli).toEqual(wrongNode);
    });

    it.each([
      ["an import", 'import { cpuUsage } from "node:process";'],
      ["an export", 'export { cpuUsage } from "node:process";'],
      ["a namespace import", 'import * as all from "node:process";'],
    ])("runs %s before a later import of the same module, as Node does", (_name, statement) => {
      const getRuns = (type: string) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "taken.mts"),
          `${statement}\nimport { env } from "node:process";\nif (typeof env !== "${type}") throw new Error("env");\n`,
        );
        writeFileSync(join(directory, "outer.mts"), 'import "./taken.mts";\n');
        return [
          getExit(runNode(directory, "outer.mts")),
          getExit(runCli(directory, ["outer.mts"])),
        ];
      };
      const [node, cli] = getRuns("object");
      expect(node[0]).toBe(0);
      expect(cli).toEqual(node);
      const [wrongNode, wrongCli] = getRuns("function");
      expect(wrongNode[0]).toBe(1);
      expect(wrongCli).toEqual(wrongNode);
    });

    it("doesn't pass a program that Node rejects for a name of an earlier namespace import", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "namespace.mts"),
        'import * as all from "node:process";\nimport { env } from "node:process";\nif (typeof all.cpuUsage === "function") throw new Error("cpuUsage");\n',
      );
      expect(runNode(directory, "namespace.mts").status).toBe(1);
      const result = runCli(directory, ["namespace.mts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't run Node's process.cpuUsage, which it doesn't model yet",
      );
    });

    it("stops where a program reads the host", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "read.mjs"),
        'import { readFileSync } from "node:fs";\nreadFileSync("read.mjs");\n',
      );
      expect(runNode(directory, "read.mjs").status).toBe(0);
      const result = runCli(directory, ["read.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout + result.stderr).toContain(
        "tla-ts can't run Node's fs.readFileSync, which reads or changes the host",
      );
    });
  });

  describe("requires Node's crypto and stream as Node does", () => {
    const getScript = (type: string) =>
      `const crypto = require("crypto");\nconst stream = require("stream");\nif (crypto !== require("node:crypto") || stream !== require("node:stream")) throw new Error("same");\nif (typeof crypto !== "object" || typeof stream !== "${type}") throw new Error("type");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "streams.cjs"), getScript("function"));
      expect(runNode(directory, "streams.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["streams.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "streams.cjs"), getScript("object"));
      const result = runCli(directory, ["streams.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "streams.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("makes an AsyncLocalStorage as Node does", () => {
    const getScript = (type: string) =>
      `const Storage = require("async_hooks").AsyncLocalStorage;\nconst storage = new Storage();\nif (typeof Storage !== "function" || typeof storage !== "${type}") throw new Error("type");\nif (storage === new Storage()) throw new Error("same");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "storage.cjs"), getScript("object"));
      expect(runNode(directory, "storage.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["storage.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "storage.cjs"), getScript("function"));
      const result = runCli(directory, ["storage.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "storage.cjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("uses AsyncResource as Node does", () => {
    const getScript = (expected: number) =>
      `const { AsyncResource } = require("async_hooks");\nif (new AsyncResource("t").runInAsyncScope(() => 2) !== ${expected}) throw new Error("ran");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "resource.cjs"), getScript(2));
      expect(runNode(directory, "resource.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["resource.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "resource.cjs"), getScript(3));
      const result = runCli(directory, ["resource.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "resource.cjs")));
      expect(result.status).toBe(1);
    });

    it("stops at an instanceof, whose answer a catch would change", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "resource.cjs"),
        'const { AsyncResource } = require("async_hooks");\nconst getAnswer = () => {\n  try {\n    return ({}) instanceof AsyncResource;\n  } catch {\n    return "threw";\n  }\n};\nif (getAnswer() !== false) throw new Error("answer");\n',
      );
      expect(runNode(directory, "resource.cjs").status).toBe(0);
      const result = runCli(directory, ["resource.cjs"]);
      expect(result.status).not.toBe(1);
      expect(result.stdout).toContain("tla-ts can't run the host's AsyncResource");
    });
  });

  it("stops at the source text of a function of the host, which a program may compare", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "text.mjs"),
      'const text = Function.prototype.toString.call(structuredClone);\nif (!text.startsWith("function structuredClone(")) throw new Error("text");\n',
    );
    expect(runNode(directory, "text.mjs").status).toBe(0);
    const result = runCli(directory, ["text.mjs"]);
    expect(result.status).not.toBe(1);
    expect(result.stdout).toContain("tla-ts can't give the source text of the host's function");
  });

  describe("checks a program within the TLA+ code that Node's heap holds", () => {
    const getScript = (count: number, expected: number) =>
      `const values = [${Array.from({ length: count }, (_value, index) => `${index}.5`).join(", ")}];\nif (values.length !== ${expected}) throw new RangeError("length " + values.length);\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(10, 10));
      expect(runNode(directory, "values.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["values.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(10, 11));
      const result = runCli(directory, ["values.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "values.mjs")));
      expect(result.status).toBe(1);
    });

    it("stops at a program whose TLA+ code passes the bound", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(270_000, 270_000));
      expect(runNode(directory, "values.mjs").status).toBe(0);
      const result = runCli(directory, ["values.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stderr).toMatch(
        /^TlaTypeScriptError: tla-ts can't check a program whose TLA\+ spec has more than \d+ characters with Node's heap of \d+ MB: /,
      );
    });

    it("stops at a smaller program when Node has a smaller heap", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(30_000, 30_000));
      expect(getExit(runCli(directory, ["values.mjs"]))).toEqual([0, ""]);
      const result = spawnSync(
        process.execPath,
        ["--max-old-space-size=200", DIST_CLI, "values.mjs"],
        { cwd: directory, encoding: "utf8" },
      );
      expect(result.status).toBe(255);
      expect(result.stderr).toMatch(
        /^TlaTypeScriptError: tla-ts can't check a program whose TLA\+ spec has more than \d+ characters with Node's heap of \d+ MB: this program's has more than \d+, which a check would parse and run past the heap\. Node's --max-old-space-size flag gives it a larger heap\. /,
      );
    });

    const getRepeats = (count: number) => {
      const values = Array.from({ length: 40 }, (_value, index) => `${index}.5`).join(", ");
      const text = Array.from({ length: 7000 }, (_value, index) =>
        String.fromCharCode(97 + ((index * 7) % 26)),
      ).join("");
      return `${Array.from({ length: count }, (_value, index) => `const f${index} = () => /* ${"x".repeat(1200)} */ [[0.5, 1.5], ${values}];`).join("\n")}\n${Array.from({ length: 200 }, (_value, index) => `const s${index} = "${text}";`).join("\n")}\nif (f0().length !== 41 || s0 !== s199) throw new RangeError("length");\n`;
    };

    it("checks a program just under the bound whose repeated functions and strings compact", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "repeats.cjs"), getRepeats(996));
      expect(runNode(directory, "repeats.cjs").status).toBe(0);
      const result = spawnSync(
        process.execPath,
        ["--max-old-space-size=200", DIST_CLI, "repeats.cjs"],
        { cwd: directory, encoding: "utf8" },
      );
      expect(getExit(result)).toEqual([0, ""]);
    });

    it("stops at a program just over the bound whose repeated functions and strings compact", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "repeats.cjs"), getRepeats(998));
      expect(runNode(directory, "repeats.cjs").status).toBe(0);
      const result = spawnSync(
        process.execPath,
        ["--max-old-space-size=200", DIST_CLI, "repeats.cjs"],
        { cwd: directory, encoding: "utf8" },
      );
      expect(result.status).toBe(255);
      expect(result.stderr).toMatch(
        /^TlaTypeScriptError: tla-ts can't check a program whose TLA\+ spec has more than \d+ characters with Node's heap of \d+ MB: this program's has \d+, which a check would parse and run past the heap\. /,
      );
    });

    it("counts a program whose least TLA+ stays under the bound after it compacts the program", () => {
      const directory = copyFixtures("passing");
      const values = Array.from({ length: 39 }, (_value, index) => `${index + 1}.5`).join(", ");
      writeFileSync(
        join(directory, "functions.cjs"),
        `${Array.from({ length: 2000 }, (_value, index) => `const h${index} = () => 0.5;\nconst f${index} = () => [h${index}(), ${values}];`).join("\n")}\nif (f0().length !== 40) throw new RangeError("length");\n`,
      );
      const result = spawnSync(
        process.execPath,
        ["--max-old-space-size=150", DIST_CLI, "functions.cjs"],
        { cwd: directory, encoding: "utf8" },
      );
      expect(result.status).toBe(255);
      expect(result.stderr).toMatch(
        /^TlaTypeScriptError: tla-ts can't check a program whose TLA\+ spec has more than \d+ characters with Node's heap of \d+ MB: this program's has \d+, which a check would parse and run past the heap\. /,
      );
    });
  });

  describe("reads Node's performance as Node does", () => {
    const getScript = (kind: string) =>
      `const isClock = typeof performance === "object" && typeof performance.now === "${kind}";\nif (!isClock) throw new Error("clock");\nconst start = performance.now();\nif (typeof start !== "number") throw new Error("start");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "clock.cjs"), getScript("function"));
      expect(runNode(directory, "clock.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["clock.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "clock.cjs"), getScript("object"));
      const result = runCli(directory, ["clock.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "clock.cjs")));
      expect(result.status).toBe(1);
    });

    it("stops where the program calls now on another object, whose TypeError a catch would see", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "clock.cjs"),
        'const getAnswer = () => {\n  try {\n    return typeof performance.now.call({});\n  } catch (error) {\n    return error.name;\n  }\n};\nif (getAnswer() !== "TypeError") throw new Error("answer");\n',
      );
      expect(runNode(directory, "clock.cjs").status).toBe(0);
      const result = runCli(directory, ["clock.cjs"]);
      expect(result.status).not.toBe(1);
      expect(result.stdout).toContain("tla-ts can't run the host's performance.now");
    });

    it("accepts a program that reads the time that now gives, which is never negative", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "clock.cjs"),
        'if (performance.now() < 0) throw new Error("before");\n',
      );
      expect(runNode(directory, "clock.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["clock.cjs"]))).toEqual([0, ""]);
    });

    it("rejects a program that throws in each run the time now gives allows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "clock.cjs"),
        'if (performance.now() >= 0) throw new Error("after");\n',
      );
      const result = runCli(directory, ["clock.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "clock.cjs")));
      expect(result.status).toBe(1);
    });

    it("rejects a program that throws in each way a comparison of times with a number off the clock's grid goes", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "clock.cjs"),
        'const start = performance.now();\nconst end = performance.now();\nif (0.05 < end - start) console.timeStamp("slow");\nthrow new Error("after");\n',
      );
      const result = runCli(directory, ["clock.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "clock.cjs")));
      expect(result.stdout).toContain(
        "tla-ts takes the run where the host's clock gives -(performance.now() read 2 - performance.now() read 1) < -0.05",
      );
    });
  });

  describe("finishes zlib's work in an order that Node's thread pool allows", () => {
    const runGzip = (threads: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "gzip.cjs"),
        `const { gzip } = require("node:zlib");
const order = [];
const add = (letter) => {
  order.push(letter);
  if (order.join("") === "ba") throw new Error("the second call finished first");
};
gzip("a", () => add("a"));
gzip("b", () => add("b"));
`,
      );
      return spawnSync(process.execPath, [DIST_CLI, "gzip.cjs"], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, UV_THREADPOOL_SIZE: threads },
      });
    };

    it("starts two calls at once on two threads", () => {
      const result = runGzip("2");
      expect([result.status, result.stdout]).toEqual([
        1,
        expect.stringContaining(
          "tla-ts takes the run where gzip call 2 finishes, then gzip call 1 finishes",
        ),
      ]);
    });

    it("starts one call after the other on one thread", () => {
      expect(getExit(runGzip("1"))).toEqual([0, ""]);
    });
  });

  describe("renders Solid's renderToStringAsync, whose timeout timer Node fires only once nothing else is left", () => {
    const getScript = (fetch: string, expected: string, timeout: number) =>
      `import { createResource, Suspense } from "solid-js";
import { createComponent, escape, renderToStringAsync, ssr } from "solid-js/web";

const getUser = async (id) => {
  ${fetch};
  return \`user \${id}\`;
};
const User = (props) => {
  const [user] = createResource(() => props.id, getUser);
  return ssr(["<li>", "</li>"], escape(user()));
};
const html = await renderToStringAsync(
  () =>
    ssr(["<ul>", "</ul>"], escape(createComponent(Suspense, {
      get fallback() {
        return ssr("<li>loading</li>");
      },
      get children() {
        return [createComponent(User, { id: 1 }), createComponent(User, { id: 2 })];
      },
    }))),
  { timeoutMs: ${timeout} },
).catch(String);
const seen = html.split("<script>")[0];
if (seen !== "${expected}") throw new Error(seen);
`;
    const getDirectory = () => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "node_modules"));
      symlinkSync(
        join(import.meta.dirname, "../../node_modules/solid-js"),
        join(directory, "node_modules/solid-js"),
      );
      return directory;
    };

    it("agrees with Node where the resources settle through promises, before the timer is due", () => {
      const directory = getDirectory();
      const fetch = "await Promise.resolve()";
      writeFileSync(
        join(directory, "main.mjs"),
        getScript(fetch, "<ul><li>user 1</li><li>user 2</li></ul>", 30_000),
      );
      expect(getExit(runNode(directory, "main.mjs"))).toEqual([0, ""]);
      expect(getExit(runCli(directory, ["main.mjs"]))).toEqual([0, ""]);
      writeFileSync(
        join(directory, "main.mjs"),
        getScript(fetch, "<ul><li>user 1</li><li>user 1</li></ul>", 30_000),
      );
      const wrong = runCli(directory, ["main.mjs"]);
      expect(getExit(wrong)).toEqual(getExit(runNode(directory, "main.mjs")));
      expect(wrong.status).toBe(1);
    });

    it("agrees with Node where a resource never settles and the timer fires", () => {
      const directory = getDirectory();
      const fetch = "await new Promise(() => {})";
      writeFileSync(join(directory, "main.mjs"), getScript(fetch, "renderToString timed out", 50));
      expect(getExit(runNode(directory, "main.mjs"))).toEqual([0, ""]);
      expect(getExit(runCli(directory, ["main.mjs"]))).toEqual([0, ""]);
      writeFileSync(join(directory, "main.mjs"), getScript(fetch, "<ul><li>loading</li></ul>", 50));
      const wrong = runCli(directory, ["main.mjs"]);
      expect(getExit(wrong)).toEqual(getExit(runNode(directory, "main.mjs")));
      expect(wrong.status).toBe(1);
    });

    it("stops where a resource waits on a timer of its own, which races the timeout on Node's clock", () => {
      const directory = getDirectory();
      writeFileSync(
        join(directory, "main.mjs"),
        getScript(
          "await new Promise((resolve) => setTimeout(resolve, 10))",
          "<ul><li>user 1</li><li>user 2</li></ul>",
          30_000,
        ),
      );
      expect(runCli(directory, ["main.mjs"]).stdout).toContain(
        "tla-ts can't tell when Node fires a timer of a delay among other tasks, which its clock decides",
      );
    });
  });

  describe("takes each way of a loop that waits on the host's clock", () => {
    const getScript = (most: number) =>
      `const start = performance.now();\nlet spins = 0;\nwhile (spins < ${most} && performance.now() - start < 1000) spins += 1;\nif (spins > 3) throw new Error("spins");\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "wait.cjs"), getScript(3));
      expect(runNode(directory, "wait.cjs").status).toBe(0);
      expect(getExit(runCli(directory, ["wait.cjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "wait.cjs"), getScript(4));
      const result = runCli(directory, ["wait.cjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "wait.cjs")));
      expect(result.status).toBe(1);
    });

    it("stops where the loop may compare the clock's times without end", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "wait.cjs"),
        "const start = performance.now();\nwhile (performance.now() - start < 1);\n",
      );
      expect(runNode(directory, "wait.cjs").status).toBe(0);
      const result = runCli(directory, ["wait.cjs"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't take each way of a step or a load whose comparisons of times the host's clock gives fork more than 16 times\"",
      );
    });

    it("names React's scheduler where the scheduler's own comparisons fork without end", () => {
      const directory = copyFixtures("passing");
      const reactDom = createRequire(import.meta.url).resolve("react-dom/client");
      mkdirSync(join(directory, "node_modules"), { recursive: true });
      symlinkSync(
        dirname(createRequire(reactDom).resolve("scheduler/package.json")),
        join(directory, "node_modules/scheduler"),
      );
      writeFileSync(
        join(directory, "wait.cjs"),
        'const { unstable_shouldYield } = require("scheduler");\nwhile (!unstable_shouldYield());\n',
      );
      expect(runNode(directory, "wait.cjs").status).toBe(0);
      const result = runCli(directory, ["wait.cjs"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "whose comparisons of times the host's clock gives fork more than 16 times, the last of them in React's scheduler\"",
      );
    });
  });

  describe("stops a program as it loads without rerunning it for TLC's positions", () => {
    it("prints the stop and exits as TLC's rerun would", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "mark.cjs"), 'performance.mark("loaded");\n');
      expect(runNode(directory, "mark.cjs").status).toBe(0);
      const result = runCli(directory, ["mark.cjs"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "Computing initial states...\nError: The first argument of Assert evaluated to FALSE; the second argument was:\n\"tla-ts can't run the host's performance, which JS.tla leaves out\"\n0 states generated, 0 distinct states found, 0 states left on queue.\n",
      );
    });
  });

  describe("reads the values of Node's navigator that each run of the program shares", () => {
    const getScript = (check: string) =>
      `const isPending = typeof navigator !== "undefined" && navigator.scheduling !== undefined;\nconst facts = [typeof navigator, navigator === globalThis.navigator, navigator.userAgent, navigator.platform, navigator.language, isPending, String(navigator), navigator.toString === Object.prototype.toString].join("|");\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("navigator.mjs", getScript, { isWrong: false });
      expect(runNode(directory, "navigator.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["navigator.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("navigator.mjs", getScript, { isWrong: true });
      const result = runCli(directory, ["navigator.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "navigator.mjs")));
      expect(result.status).toBe(1);
    });

    it.each(["hardwareConcurrency", "languages", "locks", "constructor"])(
      "stops at navigator.%s, which it doesn't model",
      (key) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "navigator.mjs"), `console.log(navigator.${key});\n`);
        expect(runNode(directory, "navigator.mjs").status).toBe(0);
        const result = runCli(directory, ["navigator.mjs"]);
        expect([0, 1]).not.toContain(result.status);
        expect(result.stdout).toContain(
          `tla-ts can't run the host's navigator.${key}, which JS.tla leaves out`,
        );
      },
    );
  });

  describe("checks each file of a shared run as Node runs the file alone", () => {
    const writeModules = (directory: string) => {
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(
        join(directory, "counter.ts"),
        "export const state = { count: 0 };\nexport const bump = () => {\n  state.count += 1;\n  return state.count;\n};\n",
      );
      writeFileSync(
        join(directory, "first.ts"),
        'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const isFirst = () => seen === 1;\n',
      );
      writeFileSync(
        join(directory, "second.ts"),
        'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const isSecond = () => seen === 2;\n',
      );
      writeFileSync(
        join(directory, "alone.mjs"),
        'const second = await import("./second.ts");\nif (second.isSecond()) throw new Error("isSecond");\n',
      );
      return directory;
    };
    const getChecks = (output: string) =>
      output
        .split(/^Checking /m)
        .slice(1)
        .map((check) =>
          check.includes("Model checking completed. No error has been found.")
            ? "pass"
            : check.includes(`tla-ts can't check any export of ${check.split("\n")[0]}: `)
              ? "uncalled"
              : (/^Error: .*$/m.exec(check)?.[0] ?? check),
        );

    const getMasked = (stdout: string) =>
      stdout
        .replace(/\[pid: \d+\]/g, "")
        .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "")
        .replace(/Finished in \S+/g, "");

    it("loads TypeScript only in the process that checks the group", () => {
      const directory = writeModules(copyFixtures("passing"));
      expect(runNode(directory, "alone.mjs").status).toBe(0);
      const hook = `import { registerHooks } from "node:module";
import { workerData } from "node:worker_threads";
registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier === "./typescript/typescript.cjs") {
      console.error(workerData?.sharedGroup === undefined ? "parent" : "group");
    }
    return next(specifier, context);
  },
});`;
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          `data:text/javascript,${encodeURIComponent(hook)}`,
          DIST_CLI,
          "-shared",
          "first.ts",
          "second.ts",
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(result.status).toBe(12);
      expect(new Set(result.stderr.trim().split("\n"))).toEqual(new Set(["group"]));
      expect(getChecks(result.stdout)).toEqual([
        "pass",
        "Error: Invariant isSecond is violated by the initial state:",
      ]);
    });

    it("prints each file's check as a run of the file alone prints it", () => {
      const directory = writeModules(copyFixtures("passing"));
      expect(runNode(directory, "alone.mjs").status).toBe(0);
      const flags = ["-fp", "7", "-seed", "1"];
      const shared = runCli(directory, ["-shared", ...flags, "first.ts", "second.ts"]);
      const alone = ["first.ts", "second.ts"].map(
        (file) => `Checking ${file}\n${runCli(directory, [...flags, file]).stdout}`,
      );
      expect(getMasked(shared.stdout)).toBe(getMasked(alone.join("\n")));
      expect(getChecks(shared.stdout)).toEqual([
        "pass",
        "Error: Invariant isSecond is violated by the initial state:",
      ]);
    });

    it.each([
      ["runs", ""],
      ["throws where it runs after the others", 'if (seen === 3) throw new Error("shared");\n'],
    ])(
      "checks a module without calls that %s",
      (_kind, line) => {
        const directory = writeModules(copyFixtures("passing"));
        writeFileSync(
          join(directory, "third.ts"),
          `import { bump } from "./counter.ts";\nconst seen = bump();\n${line}export const apply = (f: (n: number) => number) => f(seen);\n`,
        );
        const result = runCli(directory, ["-shared", "first.ts", "second.ts", "third.ts"]);
        expect(
          getChecks(result.stdout).map((check) =>
            check === "pass" || check === "uncalled" ? check : "fail",
          ),
        ).toEqual(["pass", "fail", "uncalled"]);
      },
      120_000,
    );

    it("shows each file's check with the heap of a run of one file", () => {
      const directory = writeModules(copyFixtures("passing"));
      const getHeaps = (output: string) =>
        [...output.matchAll(/ with (\d+)MB heap /g)].map((match) => match[1]);
      const heap = getHeaps(runCli(directory, ["first.ts"]).stdout)[0];
      expect(heap).toBeDefined();
      expect(getHeaps(runCli(directory, ["-shared", "first.ts", "second.ts"]).stdout)).toEqual([
        heap,
        heap,
      ]);
    });

    it("prints what a file's check prints", () => {
      const directory = writeModules(copyFixtures("passing"));
      writeFileSync(
        join(directory, "thrower.ts"),
        'import { bump } from "./counter.ts";\nconst seen = bump();\nexport const check = (n: 0 | 1) => {\n  if (n === 1) throw new Error(`seen ${seen}`);\n  return true;\n};\n',
      );
      const result = runCli(directory, ["-shared", "-strictThrows", "first.ts", "thrower.ts"]);
      expect(result.stdout).toContain('"check throws: seen 1"');
    });

    it("checks each file alone without it, as Node runs it alone", () => {
      const directory = writeModules(copyFixtures("passing"));
      expect(runNode(directory, "alone.mjs").status).toBe(0);
      const result = runCli(directory, ["first.ts", "second.ts"]);
      expect(getChecks(result.stdout)).toEqual([
        "pass",
        "Error: Invariant isSecond is violated by the initial state:",
      ]);
    });
  });

  describe("reads each file's types in a program of its own", () => {
    const getKinds = (kind: string) =>
      `declare global {\n  interface Kinds {\n    ${kind}: true;\n  }\n}\n`;
    const writeModules = (directory: string) => {
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(
        join(directory, "a.ts"),
        `${getKinds("a")}let last: keyof Kinds | undefined = undefined;\nexport const pick = (kind: keyof Kinds) => {\n  last = kind;\n};\nexport const isA = () => last === undefined || last === "a";\n`,
      );
      writeFileSync(join(directory, "b.ts"), `${getKinds("b")}export const isB = () => true;\n`);
      writeFileSync(
        join(directory, "c.ts"),
        `import { isA } from "./a.ts";\n${getKinds("c")}export const isC = () => isA();\n`,
      );
      return directory;
    };
    const getChecks = (output: string) =>
      output
        .split(/^Checking /m)
        .slice(1)
        .map((check) =>
          check.includes("Model checking completed. No error has been found.")
            ? "pass"
            : check.includes(`tla-ts can't check any export of ${check.split("\n")[0]}: `)
              ? "uncalled"
              : (/^Error: .*$/m.exec(check)?.[0] ?? check),
        );
    it.each([[[]], [["-shared"]]])(
      "checks a file that another file augments as a run of it alone does, with %j",
      (flags) => {
        const directory = writeModules(copyFixtures("passing"));
        expect(runNode(directory, "a.ts").status).toBe(0);
        expect(runCli(directory, ["a.ts"]).stdout).toContain(
          "Model checking completed. No error has been found.",
        );
        const result = runCli(directory, [...flags, "a.ts", "b.ts"]);
        expect(getChecks(result.stdout)).toEqual(["pass", "pass"]);
      },
      120_000,
    );

    it("compiles a project's file after a file that another file augments, with -shared", () => {
      const directory = writeModules(copyFixtures("passing"));
      writeFileSync(
        join(directory, "tsconfig.json"),
        '{"compilerOptions":{"strict":true,"module":"nodenext","allowImportingTsExtensions":true,"noEmit":true}}',
      );
      writeFileSync(
        join(directory, "sizes.ts"),
        "export const getSize = (box: { readonly size: 0 | 1 }) => box.size;\n",
      );
      expect(runNode(directory, "sizes.ts").status).toBe(0);
      const result = runCli(directory, ["-shared", "a.ts", "b.ts", "sizes.ts"]);
      expect(getChecks(result.stdout)).toEqual(["pass", "pass", "pass"]);
      expect(result.status).toBe(0);
    });

    it("checks a file whose imports reach the augmentation", () => {
      const directory = writeModules(copyFixtures("passing"));
      const result = runCli(directory, ["a.ts", "c.ts"]);
      expect(getChecks(result.stdout)).toEqual(["pass", "pass"]);
    });

    it("rejects a file whose own imports augment what it reads", () => {
      const directory = writeModules(copyFixtures("passing"));
      writeFileSync(
        join(directory, "a.ts"),
        `import "./b.ts";\n${readFileSync(join(directory, "a.ts"), "utf8")}`,
      );
      expect(runNode(directory, "a.ts").status).toBe(0);
      const result = runCli(directory, ["a.ts", "b.ts"]);
      expect(getChecks(result.stdout)).toEqual(["Error: Invariant isA is violated.", "pass"]);
    });

    it("prints a union in a file of a shared run as a run of the file alone does", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(
        join(directory, "done.ts"),
        "export interface Done {\n  readonly done: true;\n}\n",
      );
      writeFileSync(
        join(directory, "first.ts"),
        'import type { Done } from "./done.ts";\nexport const isDone = (value: Done) => value.done;\n',
      );
      writeFileSync(
        join(directory, "second.ts"),
        'import type { Done } from "./done.ts";\nexport interface Local {\n  readonly local: true;\n}\nconst make = (): ((value: Local | Done, name: string) => boolean) => (value) => "local" in value;\nexport const isLocal: { (value: Local | Done, name: string): boolean } = make();\n',
      );
      const note =
        "tla-ts calls isLocal by its type's signature (value: Local | Done, name: string): boolean";
      expect(runCli(directory, ["second.ts"]).stdout).toContain(note);
      expect(runCli(directory, ["-shared", "first.ts", "second.ts"]).stdout).toContain(note);
    });
  });

  describe("frames a file as a run of it alone does, whatever file reads its types first", () => {
    const writeModules = (directory: string, check: string) => {
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(
        join(directory, "a.ts"),
        `type Key = "x" | "y";\nlet last: Key | undefined = undefined;\nexport const pick = (key: Key) => {\n  last = key;\n};\nexport const label = (entry: { key: "x" | "y"; [name: string]: unknown }) => {\n  last = entry.key;\n};\nexport const isPicked = () => last === undefined || ${check};\n`,
      );
      writeFileSync(
        join(directory, "b.ts"),
        'let seen: "y" | undefined = undefined;\nexport const see = (key: "y") => {\n  seen = key;\n};\nexport const isSeen = () => seen === undefined || seen === "y";\n',
      );
      return directory;
    };
    const getOutput = (stdout: string) =>
      (stdout.split("Checking a.ts\n").at(-1) ?? "")
        .replace(/\[pid: \d+\]/g, "")
        .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "")
        .replace(/Finished in \S+/g, "");
    const options = ["-noGenerateSpecTE", "-seed", "1", "-fp", "1", "-frame"];

    it.each([
      [
        'last === "x" || last === "y"',
        "Model checking completed. No error has been found.",
        "false",
      ],
      ['last === "x"', "Error: Invariant isPicked is violated.", "true"],
    ])(
      "prints a.ts where it checks %s",
      (check, verdict, isViolated) => {
        const directory = writeModules(copyFixtures("passing"), check);
        const alone = runCli(directory, [...options, "a.ts"]);
        expect(alone.stdout).toContain('Next == \\E key \\in ({"x", "y"}) : pick(key)');
        expect(alone.stdout).toContain(
          'tla-ts calls no label: its parameter entry takes values it can\'t list: { [name: string]: unknown; key: "x" | "y"; } isn\'t finite',
        );
        expect(alone.stdout).toContain(verdict);
        expect(isViolatedInNode(directory, "a.ts", 1, alone.stdout)).toBe(isViolated);
        const after = runCli(directory, [...options, "b.ts", "a.ts"]);
        expect(after.stdout).toContain("Checking a.ts\n");
        expect(getOutput(after.stdout)).toBe(getOutput(alone.stdout));
      },
      120_000,
    );

    it("prints the fields of a record of a mapped type by their names", () => {
      const directory = writeModules(copyFixtures("passing"), 'last === "x"');
      writeFileSync(
        join(directory, "a.ts"),
        'type Key = "x" | "y";\nlet last: Record<Key, boolean> | undefined = undefined;\nexport const set = (flags: Record<Key, boolean>) => {\n  last = flags;\n};\nexport const isSet = () => last === undefined || typeof last.x === "boolean";\n',
      );
      const alone = runCli(directory, [...options, "a.ts"]);
      expect(alone.stdout).toContain(
        "Next == \\E flags \\in [x : (BOOLEAN), y : (BOOLEAN)] : set(flags)",
      );
      expect(alone.stdout).toContain("Model checking completed. No error has been found.");
      const after = runCli(directory, [...options, "b.ts", "a.ts"]);
      expect(getOutput(after.stdout)).toBe(getOutput(alone.stdout));
    });

    it.each([
      ['{ fruit: "pear" } | { fruit: "apple" }', '"pear"', '"apple"'],
      ['{ fruit: "apple" } | { fruit: "pear" }', '"apple"', '"pear"'],
    ])(
      "enumerates the union %s in the order that a.ts writes it",
      (union, first, second) => {
        const directory = writeModules(copyFixtures("passing"), 'last === "x"');
        writeFileSync(
          join(directory, "a.ts"),
          `type Order = ${union};\nlet last: Order | undefined = undefined;\nexport const order = (next: Order) => {\n  last = next;\n};\nexport const isUnset = () => last === undefined;\n`,
        );
        const alone = runCli(directory, [...options, "a.ts"]);
        expect(alone.stdout).toContain(
          `Next == \\E next \\in ([fruit : ({${first}})]) \\cup ([fruit : ({${second}})]) : order(next)`,
        );
        expect(alone.stdout).toContain("Error: Invariant isUnset is violated.");
        expect(alone.stdout).toContain(`State 2: <order([fruit |-> ${first}])`);
        const after = runCli(directory, [...options, "b.ts", "a.ts"]);
        expect(getOutput(after.stdout)).toBe(getOutput(alone.stdout));
      },
      120_000,
    );
  });

  it("parses a large JSON array within a small heap", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "large.js"),
      'var body = "0,";\nfor (var i = 0; i < 18; i++) body = body + body;\nvar parsed = JSON.parse("[" + body + "0]");\nif (parsed.length !== Math.pow(2, 18) + 1) throw new Error("length " + parsed.length);\n',
    );
    const run = spawnSync(process.execPath, ["--max-old-space-size=448", DIST_CLI, "large.js"], {
      cwd: directory,
      encoding: "utf8",
    });
    expect(getExit(run)).toEqual([0, ""]);
  });

  describe("converts each substitution of a template with ToString, as Node does", () => {
    const getText = (check: string) =>
      `const o = { valueOf() { return 1; }, toString() { return "two"; } };\nlet symbol;\ntry {\n  \`\${Symbol("s")}\`;\n} catch (error) {\n  symbol = [error instanceof TypeError, error.message].join(":");\n}\nconst facts = [\`a\${o}b\`, "a" + o + "b", \`\${o}\${o}\`, \`\${10n ** 20n}\`, \`\${-0}|\${[1, [2, 3]]}|\${null}\${undefined}\`, symbol].join("|");\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("template.mjs", getText, { isWrong: false });
      expect(runNode(directory, "template.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["template.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("template.mjs", getText, { isWrong: true });
      const result = runCli(directory, ["template.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "template.mjs")));
      expect(result.status).toBe(1);
    });
  });

  describe("throws the program's RangeError for a string past V8's maximum length", () => {
    describe.each([
      ["+", "s = s + s"],
      ["+=", "s += s"],
      ["a template", "s = `${s}${s}`"],
      ["a template, before its next substitution", 's = `${s}${s}${(i -= 0.25, "")}`'],
      ["join", 's = [s, s].join("")'],
      ["join with its default separator", "s = [s, s].join()"],
      ["concat", "s = s.concat(s)"],
      ["repeat", "s = s.repeat(2)"],
      ["padStart", "s = s.padStart(s.length * 2, s)"],
      ["padEnd", "s = s.padEnd(s.length * 2, s)"],
    ])("built by %s", (_name, step) => {
      const getText = (check: string) =>
        `let s = "x";\nlet i = 0;\nlet facts;\ntry {\n  for (; i < 40; i++) ${step};\n} catch (error) {\n  facts = [i, s.length, error instanceof RangeError, error.message].join("|");\n}\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("long.mjs", getText, { isWrong: false });
        expect(runNode(directory, "long.mjs").status).toBe(0);
        expect(getExit(runCli(directory, ["long.mjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("long.mjs", getText, { isWrong: true });
        const result = runCli(directory, ["long.mjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "long.mjs")));
        expect(result.status).toBe(1);
      });
    });

    describe("pads, repeats and joins as Node does at and past the maximum length", () => {
      const getText = (check: string) =>
        `const get = (make) => {\n  try {\n    const made = make();\n    return made.length > 64 ? \`\${made.length}\` : made;\n  } catch (error) {\n    return \`\${error.constructor.name}:\${error.message}\`;\n  }\n};\nconst facts = [\n  get(() => "x".padEnd(2 ** 30, "")),\n  get(() => "x".padStart(Infinity, "")),\n  get(() => "ab".padStart(5)),\n  get(() => "ab".padEnd(5, "xy")),\n  get(() => "ab".padEnd(NaN, "xy")),\n  get(() => "x".padEnd(2 ** 29 - 24)),\n  get(() => "x".padEnd(2 ** 30)),\n  get(() => "x".padStart(Infinity)),\n  get(() => "ab".repeat(0)),\n  get(() => "".repeat(2 ** 40)),\n  get(() => "ab".repeat(2.7)),\n  get(() => "ab".repeat(NaN)),\n  get(() => "ab".repeat(-0.5)),\n  get(() => "x".repeat(2 ** 29 - 24)),\n  get(() => "x".repeat(2 ** 29)),\n  get(() => "x".repeat(-1)),\n  get(() => "x".repeat(Infinity)),\n  get(() => [1, null, undefined, true, "a", , -0, 2.5, NaN].join("-")),\n  get(() => [].join()),\n  get(() => [{ toString: () => "o" }, "p"].join("")),\n  get(() => {\n    const array = ["a", "b"];\n    Object.defineProperty(array, 1, { get: () => "g" });\n    return array.join("+");\n  }),\n  get(() => ["x".repeat(2 ** 28), "x".repeat(2 ** 28)].join("")),\n].join("|");\n${check}\n`;

      it("agrees with Node", () => {
        const directory = writeFacts("edges.mjs", getText, { isWrong: false });
        expect(runNode(directory, "edges.mjs").status).toBe(0);
        expect(getExit(runCli(directory, ["edges.mjs"]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = writeFacts("edges.mjs", getText, { isWrong: true });
        const result = runCli(directory, ["edges.mjs"]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, "edges.mjs")));
        expect(result.status).toBe(1);
      });
    });

    it("stops where Node prints the uncaught error at its operator", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "long.mjs"),
        'let s = "x";\nfor (let i = 0; i < 40; i++) s = s + s;\nconsole.log(s.length);\n',
      );
      const result = runCli(directory, ["long.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stdout, result.stderr).toContain(
        "tla-ts can't print what Node prints for this uncaught exception",
      );
    });
  });

  it.each([
    ["localeCompare", 's.localeCompare("x")', 134217729],
    ['split("")', 's.split("")', 134217729],
    ['split("x")', 's.split("x")', 134217730],
  ])(
    "stops where %s makes a sequence longer than V8's array limit",
    (_name, expression, length) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "long.mjs"),
        `const s = "x".repeat(2 ** 27 + 1);\ntry {\n  ${expression};\n} catch {}\n`,
      );
      const result = runCli(directory, ["long.mjs"]);
      expect([0, 1]).not.toContain(result.status);
      expect(result.stderr).toContain(
        `tla-ts can't hold a sequence of ${length} elements, which holds at most 134217728`,
      );
    },
  );

  describe.each([
    ["with a limit", 's.split("x", 3).length, s.split("", 2).join("+"), s.split("x", 0).length'],
    ["on a separator it doesn't hold", 's.split("y").length'],
  ])("splits a string past V8's array limit as Node does %s", (_name, expressions) => {
    const getText = (check: string) =>
      `const s = "x".repeat(2 ** 27 + 1);\nconst facts = [${expressions}].join("|");\n${check}\n`;

    it("agrees with Node", () => {
      const directory = writeFacts("long.mjs", getText, { isWrong: false });
      expect(runNode(directory, "long.mjs").status).toBe(0);
      expect(getExit(runCli(directory, ["long.mjs"]))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = writeFacts("long.mjs", getText, { isWrong: true });
      const result = runCli(directory, ["long.mjs"]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, "long.mjs")));
      expect(result.status).toBe(1);
    });
  });

  describe.each(["cjs", "mjs"])(
    "runs a .%s file of thousands of function declarations as Node does",
    (extension) => {
      const getScript = (expected: number) =>
        `${Array.from({ length: 3000 }, (_value, index) => `function f${index}() {\n  return ${index};\n}`).join("\n")}\nconst total = f0() + f1499() + f2999();\nif (total !== ${expected}) throw new RangeError("total " + total);\n`;

      it("agrees with Node", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, `many.${extension}`), getScript(4498));
        expect(runNode(directory, `many.${extension}`).status).toBe(0);
        expect(getExit(runCli(directory, [`many.${extension}`]))).toEqual([0, ""]);
      });

      it("rejects another result", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, `many.${extension}`), getScript(4499));
        const result = runCli(directory, [`many.${extension}`]);
        expect(getExit(result)).toEqual(getExit(runNode(directory, `many.${extension}`)));
        expect(result.status).toBe(1);
      });
    },
  );
});

describe("the CLI where V8 has no Uint8Array base64 methods, as on Node 24", () => {
  const COUNTER =
    "let count = 0;\n\nexport const increment = () => {\n  count += 1;\n};\n\nexport const small = () => count < 3;\n";
  const runCounter = (directory: string, units: string, nodeArgs: string[]) =>
    spawnSync(process.execPath, [...nodeArgs, DIST_CLI, "-noGenerateSpecTE", "counter.ts"], {
      cwd: directory,
      encoding: "utf8",
      env: { ...process.env, TLA_TS_MODULE_UNITS: "1", TLA_TS_UNIT_DIR: units },
    });
  const getReport = (result: ReturnType<typeof runCounter>) => [
    result.status,
    result.stdout.replace(/^(Starting|Finished|Running).*$/gm, ""),
  ];
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "counter.ts"), COUNTER);
  const units = join(directory, "units");
  mkdirSync(units, { mode: 0o700 });
  const withoutBase64 = runCounter(directory, units, ["--no-js-base-64"]);

  it("finds the violated invariant that it finds with them", () => {
    expect(withoutBase64.status, withoutBase64.stderr).toBe(12);
    expect(withoutBase64.stdout).toContain("Invariant small is violated");
    expect(getReport(withoutBase64)).toEqual(
      getReport(runCounter(directory, join(directory, "fresh-units"), [])),
    );
  });

  it("writes module units that a run with them reads back", () => {
    expect(getReport(runCounter(directory, units, []))).toEqual(getReport(withoutBase64));
  });
});
