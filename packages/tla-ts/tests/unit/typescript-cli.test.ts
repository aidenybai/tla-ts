import ts from "@typescript/typescript6";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { copyFixtures, FIXTURES, getExit, runCli, runNode } from "./typescript-cli-harness";

describe("the CLI with TypeScript files", () => {
  const getLongInputs = (offset: number) => ({
    "string.ts": `const text = JSON.parse(JSON.stringify("a".repeat(20000)));\nif (text.length !== ${20000 + offset}) throw new Error("length");\n`,
    "array.ts": `const items = JSON.parse("[" + "0,".repeat(7999) + "0]");\nif (items.length !== ${8000 + offset}) throw new Error("length");\n`,
  });

  it.each(["string.ts", "array.ts"] as const)(
    "checks %s, which loops over a long input, as Node runs it",
    (file) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), getLongInputs(0)[file]);
      expect(runNode(directory, file).status).toBe(0);
      const result = runCli(directory, [file]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    },
  );

  it("lists globalThis's names in the order of Node's main thread, not of the CLI's worker", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "order.mts"),
      'const names = Object.getOwnPropertyNames(globalThis);\nif (names.indexOf("WebAssembly") < names.indexOf("process")) throw new Error("order");\n',
    );
    expect(runNode(directory, "order.mts").status).toBe(0);
    const result = runCli(directory, ["order.mts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
  });

  it.each(["string.ts", "array.ts"] as const)(
    "exits with Node's code and stderr where %s, which loops over a long input, throws",
    (file) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), getLongInputs(1)[file]);
      const result = runCli(directory, [file]);
      expect(getExit(result)).toEqual(getExit(runNode(directory, file)));
      expect(result.status).toBe(1);
    },
    120_000,
  );

  it("exits with the code of a script's process.exit, which runs no finally, as Node does", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "exit.ts"),
      'try {\n  process.exit(3);\n} finally {\n  throw new Error("finally");\n}\n',
    );
    const result = runCli(directory, ["exit.ts"]);
    expect(getExit(result)).toEqual(getExit(runNode(directory, "exit.ts")));
    expect(result.status).toBe(3);
  });

  it("passes a script that calls process.exit(0) in a job before a timer throws, as Node does", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "exit.ts"),
      'void (async () => {\n  await null;\n  process.exit(0);\n})();\nsetTimeout(() => {\n  throw new Error("late");\n}, 0);\n',
    );
    expect(runNode(directory, "exit.ts").status).toBe(0);
    const result = runCli(directory, ["exit.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
  });

  it("checks a TypeScript file without writing the TLA+ spec and config it compiles to", () => {
    const directory = copyFixtures("passing");
    const files = readdirSync(directory);
    const result = runCli(directory, ["counter.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Parsing file ${join(realpathSync(directory), "counter.ts")}`);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.stdout).toContain("4 distinct states found");
    expect(readdirSync(directory)).toEqual(files);
  });

  it("checks a file of JSX", () => {
    const directory = copyFixtures("passing");
    cpSync(join(FIXTURES, "../jsx/likes.tsx"), join(directory, "likes.tsx"));
    const result = runCli(directory, ["likes.tsx"]);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain(`Parsing file ${join(realpathSync(directory), "likes.tsx")}`);
    expect(result.stdout).toContain("Invariant showsNoNegativeCount is violated.");
  });

  it("prints a line for each exported function that it calls nowhere, and checks the rest", () => {
    const result = runCli(copyFixtures("passing"), ["library.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "tla-ts calls no apply: its parameters make 823,543 argument lists with callbacks as tables of their first argument, more than the 10,000 it calls with values in place of a type",
    );
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
  });

  describe("reads the types an export's parameters import from another file", () => {
    const SHAPES = `export type Size = "small" | "large";\nexport interface Box {\n  readonly size: Size;\n}\nexport const area = (size: Size) => (size === "small" ? 1 : 4);\n`;
    const getModel = (limit: number) =>
      `import type { Box } from "./shapes.ts";\nimport { area } from "./shapes.ts";\nexport type { Size } from "./shapes.ts";\nexport const measure = (size: import("./shapes.ts").Size, box: Box["size"]) => {\n  if (area(size) + area(box) === ${limit}) throw new Error("measure " + size + box);\n  return area(size) + area(box);\n};\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "shapes.ts"), SHAPES);
      writeFileSync(join(directory, "measure.ts"), getModel(9));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { measure } from "./measure.ts"; measure("large", "large");',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      const result = runCli(directory, ["measure.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "shapes.ts"), SHAPES);
      writeFileSync(join(directory, "measure.ts"), getModel(8));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { measure } from "./measure.ts"; measure("large", "large");',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: measure largelarge");
      const result = runCli(directory, ["-strictThrows", "measure.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('"measure largelarge"');
    });
  });

  describe("exits as a check it can't finish where a call reads what tla-ts leaves out", () => {
    const RANDOM =
      '"tla-ts can\'t read a value made from Math.random, which the host picks at random"';

    it("exits 75 where a call reads Math.random's draw, which Node returns", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "roll.ts"),
        "export const roll = (side: 0 | 1) => Math.random() + side;\n",
      );
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { roll } from "./roll.ts"; roll(0); roll(1);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "roll.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(RANDOM);
    });

    it("exits 10 where the call throws, as Node's call does", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "roll.ts"),
        'export const roll = (side: 0 | 1) => {\n  if (side === 1) throw new Error("rolled one");\n  return side;\n};\n',
      );
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { roll } from "./roll.ts"; roll(0); roll(1);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: rolled one");
      const result = runCli(directory, ["-strictThrows", "roll.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"rolled one"');
    });

    it.each(["strict", "allowed", "absent"])(
      "checks ReadableStream with the preceding throw %s",
      (mode) => {
        const directory = copyFixtures("passing");
        const hasThrow = mode !== "absent";
        writeFileSync(
          join(directory, "stream.ts"),
          `${
            hasThrow
              ? 'export const isStream = (input: 0 | 1) => {\n  if (input === 0) throw new Error("input throws: zero");\n  return false;\n};\n'
              : ""
          }export const openReadable = () => new ReadableStream({ start(controller) { controller.close(); } });\n`,
        );
        writeFileSync(
          join(directory, "calls.ts"),
          `import { openReadable${hasThrow ? ", isStream" : ""} } from "./stream.ts";\nopenReadable();\n${hasThrow ? "isStream(0);\n" : ""}`,
        );
        const node = runNode(directory, "calls.ts");
        expect(node.status).toBe(hasThrow ? 1 : 0);
        if (hasThrow) expect(node.stderr).toContain("Error: input throws: zero");
        const result = runCli(
          directory,
          mode === "allowed" ? ["stream.ts"] : ["-strictThrows", "stream.ts"],
        );
        if (hasThrow) {
          expect(result.stdout).toContain(
            mode === "strict"
              ? '"isStream throws: input throws: zero"'
              : '"isStream throws (not a violation): input throws: zero"',
          );
        }
        expect(result.stdout).toContain("tla-ts can't run the host's ReadableStream");
        expect(result.status).toBe(mode === "strict" ? 10 : 75);
      },
    );

    it("keeps the limit exit code after a postcondition module prints a call", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "stream.ts"),
        "export const openReadable = () => new ReadableStream({ start(controller) { controller.close(); } });\n",
      );
      writeFileSync(
        join(directory, "calls.ts"),
        'import { openReadable } from "./stream.ts";\nopenReadable();\n',
      );
      writeFileSync(
        join(directory, "Log.tla"),
        `---- MODULE Log ----
EXTENDS TLC
Show == PrintT("openReadable throws: example") /\\ PrintT([function |-> "openReadable", arguments |-> <<>>])
====
`,
      );
      expect(runNode(directory, "calls.ts").status).toBe(0);
      const result = runCli(directory, [
        "-strictThrows",
        "-postCondition",
        "Log!Show",
        "stream.ts",
      ]);
      expect(result.stdout).toContain('"openReadable throws: example"');
      expect(result.stdout).toContain('function |-> "openReadable"');
      expect(result.stdout).toContain("arguments |-> <<>>");
      expect(result.stdout).toContain("tla-ts can't run the host's ReadableStream");
      expect(result.status).toBe(75);
    });
  });

  describe("names the type of each parameter whose values it can't list", () => {
    const getModel = (last: number) =>
      `interface Tree {\n  readonly children: readonly Tree[];\n}\nexport const size = (tree: Tree) => tree.children.length;\nexport const show = (value: { readonly key: string } | { readonly key: number }) => String(value.key);\nexport const first = (pair: { readonly 0: boolean; readonly 1: string }) => pair[0];\nexport const flip = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("flip " + code);\n  return 2 - code;\n};\n`;
    const NOTES = [
      "tla-ts calls no size: its parameter tree takes values it can't list: Tree holds itself, so it has no end",
      "tla-ts calls no show: its parameter value takes values it can't list: { readonly key: number; } | { readonly key: string; } mixes values that TLC can't compare, such as a string and a number",
      "tla-ts calls no first: its parameter pair takes values it can't list: { readonly 0: boolean; readonly 1: string; } has numeric keys, so every key must be a number with the same value type",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "reasons.ts"), getModel(3));
      expect(runNode(directory, "reasons.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "reasons.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "reasons.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { flip } from "./reasons.ts"; flip(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: flip 2");
      const result = runCli(directory, ["-strictThrows", "reasons.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"flip 2"');
    });
  });

  it("keeps the symbol id in a field name after importing an unused function", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), '{"type":"module"}\n');
    writeFileSync(
      join(directory, "tsconfig.json"),
      '{"compilerOptions":{"strict":true,"module":"nodenext","types":[],"allowImportingTsExtensions":true,"noEmit":true}}\n',
    );
    writeFileSync(
      join(directory, "parameters.ts"),
      "export function make(point: number): 0 {\n  return 0;\n}\n",
    );
    writeFileSync(
      join(directory, "types.ts"),
      "declare const token: unique symbol;\nexport interface Item {\n  readonly [token]: boolean;\n}\n",
    );
    writeFileSync(
      join(directory, "check.ts"),
      'import "./parameters.ts";\nimport type { Item } from "./types.ts";\nexport const inspect = (item: Item): 0 => 0;\nexport const answer = (): 0 => 0;\n',
    );
    expect(runNode(directory, "check.ts").status).toBe(0);
    const result = runCli(directory, ["check.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "tla-ts calls no inspect: its parameter item takes values it can't list: Item isn't finite: TLA+ can't name the field __@token@14\n",
    );
  });

  describe("names the union that holds itself when another union first reaches its member", () => {
    const getModel = (last: number) =>
      `interface Cell<T> {\n  readonly value: T;\n}\ninterface Item {\n  readonly next: Item | undefined;\n  readonly mark: 0 | 1;\n}\nexport const build = (cell: Cell<Item | null>) => cell.value?.mark;\nexport const turn = (cell: Cell<Item | undefined>) => cell.value?.mark;\nexport const flip = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("flip " + code);\n  return 2 - code;\n};\n`;
    const NOTES = [
      "tla-ts calls no build: its parameter cell takes values it can't list: Item holds itself, so it has no end",
      "tla-ts calls no turn: its parameter cell takes values it can't list: Item | undefined holds itself, so it has no end",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cells.ts"), getModel(3));
      expect(runNode(directory, "cells.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "cells.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cells.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { flip } from "./cells.ts"; flip(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: flip 2");
      const result = runCli(directory, ["-strictThrows", "cells.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"flip 2"');
    });
  });

  describe("names the type that holds itself from each export's own parameter", () => {
    const getModel = (last: number) =>
      `interface Left {\n  readonly right?: Right;\n  readonly mark: 0 | 1;\n}\ninterface Right {\n  readonly left?: Left;\n}\nexport const lean = (left: Left) => left.mark;\nexport const turn = (right: Right) => right.left === undefined;\nexport const flip = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("flip " + code);\n  return 2 - code;\n};\n`;
    const NOTES = [
      "tla-ts calls no lean: its parameter left takes values it can't list: Left holds itself, so it has no end",
      "tla-ts calls no turn: its parameter right takes values it can't list: Right holds itself, so it has no end",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cycle.ts"), getModel(3));
      expect(runNode(directory, "cycle.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "cycle.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cycle.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { flip } from "./cycle.ts"; flip(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: flip 2");
      const result = runCli(directory, ["-strictThrows", "cycle.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"flip 2"');
    });
  });

  describe("constructs each instantiation of a generic class from its own type argument", () => {
    const getModel = (last: number) =>
      `export class Box<T> {\n  readonly value: T;\n  constructor(value: T) {\n    this.value = value;\n  }\n  get() {\n    return this.value;\n  }\n}\nexport const make = <T>(value: T) => new Box(value);\nexport const both = (small: Box<0 | 1>, large: Box<0 | 1 | 2>) => {\n  if (small.get() === 1 && large.get() === ${last}) throw new Error("both");\n  return small.get() + large.get();\n};\n`;
    const NOTE =
      "tla-ts calls both with Box<0 | 1> := make(value), new Box(value); Box<0 | 1 | 2> := make(value), new Box(value)";

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), getModel(3));
      expect(runNode(directory, "box.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "box.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { both, make } from "./box.ts"; both(make(1), make(2));',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: both");
      const result = runCli(directory, ["-strictThrows", "box.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"both throws: both"');
    });
  });

  describe("names the bound variables of a domain it found before as it named them the first time", () => {
    const getModel = (last: number) =>
      `export const pick = <E extends readonly (0 | 1)[]>(elements: E) => elements.length;\nexport const take = <F extends readonly (0 | 1)[]>(items: F) => {\n  if (items.length === ${last}) throw new Error("take");\n  return items.length;\n};\n`;
    const NOTES = [
      "tla-ts calls pick with E := UNION {[1..length -> (({0, 1}))] : length \\in 0..3}; arrays up to length 3",
      "tla-ts calls take with F := UNION {[1..length_3 -> (({0, 1}))] : length_3 \\in 0..3}; arrays up to length 3",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(4));
      expect(runNode(directory, "pick.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(3));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { take } from "./pick.ts"; take([0, 0, 0]);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: take");
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"take throws: take"');
    });
  });

  describe("replays the array length and tuple element of a type parameter's bound", () => {
    const checkRows = (last: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "rows.ts"),
        `type Batch = readonly [readonly 0[]];\nexport const length_2 = (items: readonly 0[]) => items.length;\nexport const read = <First extends Batch>(rows: First) => rows[0].length;\nexport const check = <Second extends Batch>(rows: Second) => {\n  if (rows[0].length === ${last}) throw new Error("rows");\n  return rows[0].length;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { read, check } from "./rows.ts"; for (const row of [[], [0], [0, 0], [0, 0, 0]]) if (read([row]) !== check([row])) throw new Error("length");',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const result = runCli(directory, ["-strictThrows", "rows.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls read with First := {<<element>> : element \\in (UNION {[1..length_4 -> ({0})] : length_4 \\in 0..3})}; arrays up to length 3",
      );
      expect(result.stdout).toContain(
        "tla-ts calls check with Second := {<<element_3>> : element_3 \\in (UNION {[1..length_7 -> ({0})] : length_7 \\in 0..3})}; arrays up to length 3",
      );
      return { node, result };
    };

    it("checks the same four lengths as Node", () => {
      const checks = checkRows(4);
      expect(checks.node.status).toBe(0);
      expect(checks.result.status).toBe(0);
      expect(checks.result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("reports the throw on the last length", () => {
      const checks = checkRows(3);
      expect(checks.node.stderr).toContain("Error: rows");
      expect(checks.result.status).not.toBe(0);
      expect(checks.result.stdout).toContain('"check throws: rows"');
    });
  });

  describe("stops comparing a type's values at the first member or field that TLC can't compare", () => {
    const DEPTH = 40;
    const getModel = (thrown: string) =>
      `export const pick = (flag: boolean, mixed?: "a" | 0 | Box, held?: 0 | Holder) => {\n  if (${thrown}) throw new Error("pick");\n  return 0;\n};\nexport interface Box {\n  readonly node: Node${DEPTH};\n}\nexport interface Holder {\n  readonly tag: string | number | Node${DEPTH};\n  readonly node: Node${DEPTH};\n}\nexport class Node0 {\n  read() {\n    return 0;\n  }\n}\n${Array.from(
        { length: DEPTH },
        (_value, index) =>
          `export class Node${index + 1} {\n  declare readonly left: Node${index};\n  declare readonly right: Node${index};\n  read() {\n    return ${index + 1};\n  }\n}\n`,
      ).join("")}`;
    const NOTES = [
      "tla-ts calls pick without mixed: its parameter mixed is a union of string, number and object, whose values TLC can't compare",
      "tla-ts calls pick without held: its parameter held is a union of number and object, whose values TLC can't compare",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel('mixed === "a"'));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { pick } from "./pick.ts"; pick(false); pick(true);',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel("flag && held === undefined"));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { pick } from "./pick.ts"; pick(true);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: pick");
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"pick throws: pick"');
    });
  });

  describe("constructs no class inside the construction of the same class", () => {
    const getModel = (last: number) =>
      `export class Box<T> {\n  readonly value: T;\n  constructor(value: T) {\n    this.value = value;\n  }\n  get() {\n    return this.value;\n  }\n}\nexport const make = <T>(value: T) => new Box(value);\ninterface Pair {\n  readonly first: Box<0 | 1>;\n}\nexport const open = (pair: Pair) => {\n  if (pair.first.get() === ${last}) throw new Error("open");\n  return pair.first.get();\n};\nexport const wrap = (box: Box<Pair>) => box.get().first.get();\n`;
    const NOTES = [
      "tla-ts calls open with Box<0 | 1> := make(value), new Box(value)",
      "tla-ts calls no wrap: its parameter box is an instance of a class, whose values tla-ts can't list",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel(3));
      expect(runNode(directory, "pair.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel(1));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { make, open } from "./pair.ts"; open({ first: make(1) });',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: open");
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).not.toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain('"open throws: open"');
    });
  });

  describe("constructs a class as deep as the construction where it first found it allows", () => {
    const CLASSES =
      "export class Leaf {\n  readonly value: 0 | 1;\n  constructor(value: 0 | 1) {\n    this.value = value;\n  }\n}\nexport class Middle {\n  readonly leaf: Leaf;\n  constructor(leaf: Leaf) {\n    this.leaf = leaf;\n  }\n}\nexport class Top {\n  readonly middle: Middle;\n  constructor(middle: Middle) {\n    this.middle = middle;\n  }\n}\n";
    const getModel = (isTopFirst: boolean, last: number) => {
      const readMiddle = `export const readMiddle = (middle: Middle) => {\n  if (middle.leaf.value === ${last}) throw new Error("readMiddle");\n  return middle.leaf.value;\n};\n`;
      const readTop = "export const readTop = (top: Top) => top.middle.leaf.value;\n";
      return CLASSES + (isTopFirst ? readTop + readMiddle : readMiddle + readTop);
    };
    const NOTES = [
      "tla-ts calls readMiddle with Leaf := new Leaf(value); Middle := new Middle(leaf)",
      "tla-ts calls no readTop: its parameter top is an instance of a class, whose values tla-ts can't list",
    ];

    for (const isTopFirst of [false, true]) {
      const order = isTopFirst ? "readTop" : "readMiddle";

      it(`agrees with Node when ${order} comes first`, () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "chain.ts"), getModel(isTopFirst, 3));
        expect(runNode(directory, "chain.ts").status).toBe(0);
        const result = runCli(directory, ["-strictThrows", "chain.ts"]);
        expect(result.status).toBe(0);
        for (const note of NOTES) expect(result.stdout).toContain(note);
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
      });

      it(`rejects another result when ${order} comes first`, () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "chain.ts"), getModel(isTopFirst, 1));
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            'import { Leaf, Middle, readMiddle } from "./chain.ts"; readMiddle(new Middle(new Leaf(1)));',
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stderr).toContain("Error: readMiddle");
        const result = runCli(directory, ["-strictThrows", "chain.ts"]);
        expect(result.status).not.toBe(0);
        for (const note of NOTES) expect(result.stdout).toContain(note);
        expect(result.stdout).toContain('"readMiddle throws: readMiddle"');
      });
    }
  });

  describe("calls an export only where its argument lists fit in a set", () => {
    const getModel = (last: number) =>
      `type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;\ntype Small = 0 | 1 | 2 | 3 | 4;\nexport const pair = (a: Digit, b: Digit) => {\n  if (a === 9 && b === ${last}) throw new Error("pair " + a + b);\n  return a + b;\n};\nexport const triple = (a: Small, b: Small, c: Small) => {\n  throw new Error("triple " + a + b + c);\n};\n`;
    const NOTE =
      "tla-ts calls no triple: its parameters make 125 argument lists, more than the 100 it lists";

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bound.ts"), getModel(10));
      expect(runNode(directory, "bound.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "-maxSetSize", "100", "bound.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bound.ts"), getModel(9));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { pair } from "./bound.ts"; pair(9, 9);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: pair 99");
      const result = runCli(directory, ["-strictThrows", "-maxSetSize", "100", "bound.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('the second argument was:\n"pair 99"');
    });
  });

  describe("names an export whose parameter has more values than a double can count", () => {
    const getModel = (last: number) =>
      `export const apply = (f: (a: number) => (b: number) => (c: number) => (d: number) => boolean) =>\n  f(0)(0)(0)(0);\nexport const flip = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("flip " + code);\n  return 2 - code;\n};\n`;
    const NOTE =
      "tla-ts calls no apply: its parameter f takes values it can't list: (a: number) => (b: number) => (c: number) => (d: number) => boolean isn't finite: it has more than 1000000 values, which TLC lists at most";

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "nested.ts"), getModel(3));
      expect(runNode(directory, "nested.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "nested.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "nested.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { flip } from "./nested.ts"; flip(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: flip 2");
      const result = runCli(directory, ["-strictThrows", "nested.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"flip 2"');
    });
  });

  describe("names an export that a constant of the runtime's modules takes", () => {
    const getModel = (last: number) =>
      `export const Empty = (code: 0 | 1 | 2) => {\n  if (code === ${last}) throw new Error("Empty " + code);\n  return code + 1;\n};\nexport const None = (flag: boolean) => !flag;\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "empty.ts"), getModel(3));
      expect(runNode(directory, "empty.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "empty.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "empty.ts"), getModel(2));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { Empty } from "./empty.ts"; Empty(2);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: Empty 2");
      const result = runCli(directory, ["-strictThrows", "empty.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('the second argument was:\n"Empty 2"');
    });
  });

  describe("checks a model without state", () => {
    const getModel = (binding: string) =>
      `const g = ${binding};\nexport const isSet = (): boolean => g !== null;\n`;

    it("agrees with Node where the check runs", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "held.ts"), getModel("[1, 2]"));
      expect(runNode(directory, "held.ts").status).toBe(0);
      const result = runCli(directory, ["held.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("checks on the heap model, rather than failing its config, where the lowered state stops", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "held.ts"), getModel("globalThis as unknown as object"));
      expect(runNode(directory, "held.ts").status).toBe(0);
      const result = runCli(directory, ["held.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.stdout).not.toContain("lowered state");
      expect(result.stdout).not.toContain("did not specify the initial state predicate");
    });
  });

  describe("calls no export whose record of optional fields has more values than TLC lists", () => {
    const getModel = (count: number, throws: string) =>
      `export const pick = (options: { ${Array.from({ length: count }, (_value, index) => `f${index}?: boolean`).join("; ")} }) => {\n  if (${throws}) throw new Error("pick " + Object.keys(options).join());\n  return Object.keys(options).length;\n};\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "options.ts"),
        getModel(24, "options.f0 === true && options.f1 === false"),
      );
      expect(runNode(directory, "options.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "options.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toMatch(
        /tla-ts calls no pick: its parameter options takes values it can't list: .* isn't finite: it has more than 1000000 values, which TLC lists at most/,
      );
      expect(result.stdout).toContain(
        "tla-ts can't check any export of options.ts: it calls no function that it exports, for the reasons above\n",
      );
      expect(result.stdout).not.toContain("No error has been found");
    });

    describe("lists records whose TLA+ is exactly 1,000,000 characters", () => {
      const runLength = (length: number) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "flag.ts"),
          `export const count = (flag: { a?: "${"x".repeat(length)}" }, held: object) => Object.keys(flag).length + Object.keys(held).length;\n`,
        );
        return runCli(directory, ["-strictThrows", "flag.ts"]).stdout;
      };

      it("lists the records at the limit", () => {
        const stdout = runLength(999_960);
        expect(stdout).toContain("its parameter held takes values it can't list");
        expect(stdout).not.toContain("would run past");
      });

      it("notes records one character over the limit", () => {
        const stdout = runLength(999_961);
        expect(stdout).toContain("its parameter flag takes values it can't list");
        expect(stdout).toContain("its 2 records' TLA+ would run past 1,000,000 characters");
      });
    });

    it("notes an export whose records' TLA+ is too long to write", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "flags.ts"),
        `export const count = (flags: { ${Array.from({ length: 12 }, (_value, index) => `f${index}?: "${"x".repeat(32)}"`).join("; ")} }) => Object.keys(flags).length;\n`,
      );
      expect(runNode(directory, "flags.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "flags.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain("records' TLA+ would run past 1,000,000 characters");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "options.ts"),
        getModel(2, "options.f0 === true && options.f1 === false"),
      );
      const result = runCli(directory, ["-strictThrows", "options.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('the second argument was:\n"pick f0,f1"');
    });
  });

  describe("says what a check of a module's exports leaves unchecked", () => {
    const check = (file: string, source: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), source);
      expect(runNode(directory, file).status).toBe(0);
      return runCli(directory, [file]);
    };

    it("checks no export of a module that exports no function by name", () => {
      const result = check(
        "kinds.ts",
        'export type Kind = "a" | "b";\nexport declare const brand: unique symbol;\nconst label: Kind = "a";\nexport default label;\n',
      );
      expect(getExit(result)).toEqual([75, ""]);
      expect(result.stdout).toContain(
        "\ntla-ts can't check any export of kinds.ts: it calls only the functions that a module exports by name, and kinds.ts exports none\nFinished in ",
      );
      expect(result.stdout).not.toContain("No error has been found");
    });

    it("checks a script that exports nothing as Node runs it", () => {
      const result = check(
        "script.ts",
        'export {};\nconst label = (kind: "a") => kind;\nlabel("a");\n',
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.stdout).not.toContain("tla-ts can't check");
    });

    it("notes a boolean export with parameters in a model with state, which it checks only for a throw", () => {
      const result = check(
        "balances.ts",
        'let balances = { alice: 2, bob: 2 };\nexport const transfer = (from: "alice" | "bob", to: "alice" | "bob", amount: 1 | 2) => {\n  if (balances[to] + amount > 6) return;\n  balances[from] -= amount;\n  balances[to] += amount;\n};\nexport const nonNeg = (who: "alice" | "bob") => balances[who] >= 0;\n',
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain(
        "tla-ts checks nonNeg only for a throw: it returns a boolean but takes parameters, and only a function with none is an invariant",
      );
    });

    it("notes no boolean export with parameters in a module without state", () => {
      const result = check("even.ts", "export const isEven = (value: 1 | 2) => value % 2 === 0;\n");
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).not.toContain("only for a throw");
    });

    it("counts the exports that it calls where it calls some", () => {
      const result = check(
        "partial.ts",
        "export const flip = (flag: boolean) => !flag;\nexport const keep = (value: never) => value;\n",
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain(
        "tla-ts calls no keep: its parameter value takes values it can't list: never isn't finite",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.stdout).toContain(
        "\ntla-ts checks 1 of the 2 functions that partial.ts exports: the lines above say why it calls none of the others\nFinished in ",
      );
    });

    it("counts the async and generator exports among those it calls none of", () => {
      const result = check(
        "mixed.ts",
        "export const flip = (flag: boolean) => !flag;\nexport function* count(limit: 0 | 1) {\n  yield limit;\n}\nexport async function* stream(limit: 0 | 1) {\n  yield limit;\n}\n",
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain(
        "tla-ts calls no count: it is a generator\ntla-ts calls no stream: it is an async generator\n",
      );
      expect(result.stdout).toContain(
        "\ntla-ts checks 1 of the 3 functions that mixed.ts exports: the lines above say why it calls none of the others\nFinished in ",
      );
    });

    it("counts nothing where it calls every export", () => {
      const result = check(
        "whole.ts",
        "export const flip = (flag: boolean) => !flag;\nexport const same = (flag: boolean) => flag;\n",
      );
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).not.toContain("tla-ts checks ");
      expect(result.stdout).not.toContain("tla-ts calls no ");
    });
  });

  it.each([
    ['throw new RangeError("too big")', '["too big"]'],
    ["return 0", "[]"],
  ])(
    "agrees with Node where an export aliases a bound static method that runs %s on 2",
    (big, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "codec.ts"),
        `export default class Codec {\n  static defaultInstance = new Codec();\n  encode(value: 0 | 1 | 2): number {\n    if (value === 2) ${big};\n    return value + 1;\n  }\n  static encode = Codec.defaultInstance.encode.bind(Codec.defaultInstance);\n}\nexport const encode = Codec.encode;\nexport const PI = Math.PI;\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const codec = await import(${JSON.stringify(pathToFileURL(join(directory, "codec.ts")).href)});\nconst thrown = new Set();\nfor (const value of [0, 1, 2]) {\n  try {\n    codec.encode(value);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "codec.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls encode by its type's signature (value: 0 | 1 | 2): number\n",
      );
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "encode throws: too big",
      );
    },
  );

  it.each([
    ['x === 2 || y === "b"', "[]"],
    ['y === "a"', '["thrown"]'],
  ])("agrees with Node where an overloaded export throws on %s", (thrownWhere, thrown) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "pick.ts"),
      `export function pick(x: 1): number;\nexport function pick(x: 1, y: "a"): number;\nexport function pick(x: 1 | 2, y?: "a" | "b"): number {\n  if (${thrownWhere}) throw new Error("thrown");\n  return x;\n}\n`,
    );
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { pick } = await import(${JSON.stringify(pathToFileURL(join(directory, "pick.ts")).href)});\nconst thrown = new Set();\nfor (const call of [() => pick(1), () => pick(1, "a")]) {\n  try {\n    call();\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
      ],
      { cwd: directory, encoding: "utf8" },
    );
    expect(node.stdout.trim()).toBe(thrown);
    const result = runCli(directory, ["-strictThrows", "pick.ts"]);
    expect(result.stdout).toContain(
      'tla-ts calls pick by its signature (x: 1, y: "a"): number, of 2, which takes the most parameters\n',
    );
    expect(result.status).toBe(thrown === "[]" ? 0 : 10);
    expect(result.stdout).toContain(
      thrown === "[]" ? "No error has been found" : "pick throws: thrown",
    );
  });

  it.each([
    ["pattern !== undefined", "[]"],
    ["bound === 1", '["thrown"]'],
  ])(
    "agrees with Node where an export throws on %s, leaving out an optional parameter whose values tla-ts can't list",
    (thrownWhere, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "bound.ts"),
        `export const isAbove = (bound: 0 | 1, pattern?: RegExp) => {\n  if (${thrownWhere}) throw new Error("thrown");\n  return bound;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { isAbove } = await import(${JSON.stringify(pathToFileURL(join(directory, "bound.ts")).href)});\nconst thrown = new Set();\nfor (const bound of [0, 1]) {\n  try {\n    isAbove(bound);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "bound.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls isAbove without pattern: its parameter pattern is a union with an object with methods, whose values tla-ts can't list\n",
      );
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "isAbove throws: thrown",
      );
    },
  );

  it.each([
    ["fs.length > 1", "[]"],
    ["fs.length === 1 && fs[0](a) === 1", '["thrown"]'],
  ])(
    "agrees with Node where an overloaded export with a rest implementation throws where %s",
    (thrownWhere, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "apply.ts"),
        `export function apply(a: 0 | 1): number;\nexport function apply(a: 0 | 1, f: (value: 0 | 1) => 0 | 1): number;\nexport function apply(a: 0 | 1, ...fs: Array<(value: 0 | 1) => 0 | 1>): number {\n  if (${thrownWhere}) throw new Error("thrown");\n  return a;\n}\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { apply } = await import(${JSON.stringify(pathToFileURL(join(directory, "apply.ts")).href)});\nconst thrown = new Set();\nconst tables = [[0, 0], [0, 1], [1, 0], [1, 1]].map((row) => (value) => row[value]);\nfor (const a of [0, 1]) {\n  for (const call of [() => apply(a), ...tables.map((table) => () => apply(a, table))]) {\n    try {\n      call();\n    } catch (error) {\n      thrown.add(error.message);\n    }\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "apply.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls apply by its signature (a: 0 | 1, f: (value: 0 | 1) => 0 | 1): number, of 2, which takes the most parameters",
      );
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "apply throws: thrown",
      );
    },
  );

  it("agrees with Node where a constructor's rest parameter needs an element", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "pair.ts"),
      `export interface Pair {\n  readonly items: ReadonlyArray<0 | 1>;\n  readonly size: () => number;\n}\nconst create = (items: ReadonlyArray<0 | 1>): Pair => ({ items, size: () => items.length });\nexport const of = (a: 0 | 1): Pair => create([a]);\nexport const make = <As extends readonly [0 | 1, ...Array<0 | 1>]>(...as: As): Pair => create(as);\nexport const head = (self: Pair): 0 | 1 => {\n  if (self.items.length === 0) throw new Error("empty");\n  return self.items[0];\n};\n`,
    );
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { of, make, head } = await import(${JSON.stringify(pathToFileURL(join(directory, "pair.ts")).href)});\nconst thrown = new Set();\nconst pairs = [of(0), of(1), make(0), make(1), make(0, 1), make(1, 1, 0)];\nfor (const pair of pairs) {\n  try {\n    head(pair);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
      ],
      { cwd: directory, encoding: "utf8" },
    );
    expect(node.stdout.trim()).toBe("[]");
    const result = runCli(directory, ["-strictThrows", "pair.ts"]);
    expect(result.stdout).not.toContain("make()");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No error has been found");
  });

  it.each([
    [
      "A",
      "body()",
      "function () {\n  return this ?? 0;\n}",
      0,
      'tla-ts calls read with A := {0, 1, 2}; Self := {0, 1, 2}; Box<A> := import("./box.ts").gen(self, body), import("./box.ts").gen(body); callbacks as tables of no argument\n',
    ],
    [
      "Generator<never, A, never>",
      "body().next().value",
      "function* () {\n  return this ?? 0;\n}",
      75,
      "tla-ts calls no read: its parameter box takes values it can't list: unique symbol isn't finite: use a union of literals, or records, tuples, and sets of them\n",
    ],
  ])(
    "calls a constructor whose rest parameter is a union of tuples only with the argument lists TypeScript allows, where its body returns %s",
    (returned, read, value, status, shown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "box.ts"),
        `const TypeId: unique symbol = Symbol.for("Box");\n\nexport interface Box<A> {\n  readonly [TypeId]: typeof TypeId;\n  readonly value: A;\n}\n\nexport type Gen = <Self, A>(\n  ...args: [self: Self, body: (this: Self) => ${returned}] | [body: () => ${returned}]\n) => Box<A>;\n\nexport const gen: Gen = (...args) => {\n  const body = args.length === 1 ? args[0] : args[1].bind(args[0]);\n  return { [TypeId]: TypeId, value: ${read} };\n};\n`,
      );
      writeFileSync(
        join(directory, "read.ts"),
        'import { type Box } from "./box.ts";\n\nexport const read = <A>(box: Box<A>): A => box.value;\n',
      );
      writeFileSync(join(directory, "call.ts"), 'import { gen } from "./box.ts";\n\ngen();\n');
      const program = ts.createProgram([join(directory, "call.ts")], {
        strict: true,
        noEmit: true,
        allowImportingTsExtensions: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.NodeNext,
      });
      expect(ts.getPreEmitDiagnostics(program).map((diagnostic) => diagnostic.code)).toEqual([
        2345,
      ]);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { gen } = await import(${JSON.stringify(pathToFileURL(join(directory, "box.ts")).href)});\nconst body = ${value};\nconst results = [];\nfor (const call of [() => gen(body), () => gen(1, body), () => gen()]) {\n  try {\n    results.push(call().value);\n  } catch (error) {\n    results.push(error.message);\n  }\n}\nconsole.log(JSON.stringify(results));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(
        `[0,1,"Cannot read properties of undefined (reading 'bind')"]`,
      );
      const result = runCli(directory, ["-strictThrows", "read.ts"]);
      expect(result.stdout).not.toContain("gen()");
      expect(result.stdout).toContain(shown);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        status === 0
          ? "No error has been found"
          : "tla-ts can't check any export of read.ts: it calls no function that it exports",
      );
    },
  );

  it.each([
    ["export const isEmpty = () => false;\n", 12],
    ["", 0],
  ])(
    "checks a boolean function that a call builds for throws, not as an invariant, beside %j",
    (written, status) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "constants.ts"),
        `const constant =\n  <A>(value: A): (() => A) =>\n  () =>\n    value;\nexport const constFalse: () => boolean = constant(false);\nexport const constTrue = constant(true);\n${written}`,
      );
      const result = runCli(directory, ["constants.ts"]);
      expect(result.stdout).not.toContain("Invariant constFalse");
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        status === 0 ? "No error has been found" : "Invariant isEmpty is violated",
      );
    },
  );

  it.each([
    ["s.length > 2", "[]"],
    ['s === "°C"', '["thrown"]'],
  ])(
    "agrees with Node where an export takes string literals outside ASCII and throws where %s",
    (thrownWhere, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "unit.ts"),
        `export const f = (s: "é" | "°C" | "😀" | "a"): number => {\n  if (${thrownWhere}) throw new Error("thrown");\n  return s.length;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { f } = await import(${JSON.stringify(pathToFileURL(join(directory, "unit.ts")).href)});\nconst thrown = new Set();\nfor (const s of ["é", "°C", "😀", "a"]) {\n  try {\n    f(s);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "unit.ts"]);
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "f throws: thrown",
      );
    },
  );

  it.each([
    ['"string"', "[]"],
    ['"number"', '["thrown"]'],
  ])(
    "agrees with Node where an export of a module without imports reads import.meta's url as a %s",
    (urlType, thrown) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "meta.ts"),
        `export const f = (x: 1 | 2): string => {\n  if (typeof import.meta.url !== ${urlType}) throw new Error("thrown");\n  return typeof import.meta.url + x;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { f } = await import(${JSON.stringify(pathToFileURL(join(directory, "meta.ts")).href)});\nconst thrown = new Set();\nfor (const x of [1, 2]) {\n  try {\n    f(x);\n  } catch (error) {\n    thrown.add(error.message);\n  }\n}\nconsole.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(thrown);
      const result = runCli(directory, ["-strictThrows", "meta.ts"]);
      expect(result.status).toBe(thrown === "[]" ? 0 : 10);
      expect(result.stdout).toContain(
        thrown === "[]" ? "No error has been found" : "f throws: thrown",
      );
    },
  );

  it.each([
    ["object", true],
    ["1 | 2", false],
  ])(
    "names each export it calls no part of as Node imports it, where it takes %s",
    (type, isUnlisted) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "names.ts"),
        `export const $ = (s: ${type}): number => 1;\nexport const $$ = (s: ${type}): number => 2;\nexport const f = (s: ${type}): number => 3;\nexport const café = (s: ${type}): number => 4;\nexport const $gen = function* (s: ${type}) {\n  yield 5;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          'console.log(JSON.stringify(Object.keys(await import("./names.ts"))));',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const exported: string[] = JSON.parse(node.stdout);
      const result = runCli(directory, ["names.ts"]);
      expect((result.stdout.match(/(?<=^tla-ts calls no )\S+(?=:)/gm) ?? []).toSorted()).toEqual(
        isUnlisted ? exported.toSorted() : ["$gen"],
      );
    },
  );

  it.each(["!==", "==="])(
    "names an invariant of a module without state that Node finds false, where it compares %s",
    (operator) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "deno.ts"),
        `export const isDeno = () => typeof Deno ${operator} "undefined";\n`,
      );
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", 'console.log((await import("./deno.ts")).isDeno());'],
        { cwd: directory, encoding: "utf8" },
      );
      const result = runCli(directory, ["deno.ts"]);
      expect(result.status).toBe(node.stdout.trim() === "true" ? 0 : 12);
      expect(result.stdout).toContain(
        node.stdout.trim() === "true"
          ? "No error has been found"
          : "Error: Invariant isDeno is violated by the initial state:",
      );
    },
  );

  describe.each([
    [
      "a comment",
      "// comment\nlet t: ReturnType<typeof setTimeout> | null = null;\nexport const start = (): void => {\n  if (t === null) t = setTimeout(() => {}, 10);\n};\n",
      3,
    ],
    [
      "export on the same line",
      "export const start = (): void => { if (t === undefined) t = setTimeout(() => {}, 10); };\nlet t: ReturnType<typeof setTimeout> | undefined;\n",
      1,
    ],
    [
      "a list of exports",
      "export {\n  start,\n};\nlet t: ReturnType<typeof setTimeout> | undefined;\nconst start = (): void => {\n  if (t === undefined) t = setTimeout(() => {}, 10);\n};\n",
      5,
    ],
  ])(
    "keeps the value of setTimeout and runs the timer of a delay, after %s",
    (_label, source, line) => {
      const runStart = (directory: string) =>
        spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `const { start } = await import("./timer.ts");\nstart();\n`,
          ],
          { cwd: directory, encoding: "utf8" },
        );

      it("agrees with Node", () => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "timer.ts"), source);
        const node = runStart(directory);
        expect([node.status, node.stderr]).toEqual([0, ""]);
        const result = runCli(directory, ["-strictThrows", "timer.ts"]);
        expect(getExit(result)).toEqual([0, ""]);
        expect(result.stdout).toContain("Model checking completed. No error has been found.");
      });

      it("fails where the timer's callback throws, as Node does", () => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "timer.ts"),
          source.replace("() => {}", '() => {\n    throw new Error("tick");\n  }'),
        );
        const node = runStart(directory);
        expect(node.status).toBe(1);
        expect(node.stderr).toContain("Error: tick");
        const result = runCli(directory, ["-strictThrows", "timer.ts"]);
        expect(result.status).toBe(14);
        expect(result.stdout).toContain(
          `the second argument was:\n"start throws: tick (arguments <<>>, at timer.ts:${line})"\n`,
        );
      });
    },
  );

  describe("reports each export that throws, with its own message, where -strictThrows fails on any throw", () => {
    const getModel = (secondThrows: string) =>
      `export const first = (n: 0 | 1 | 2) => {\n  if (n === 1) throw new Error("first " + n);\n  return n;\n};\nexport const second = (flag: boolean) => {\n  if (${secondThrows}) throw new RangeError("second " + flag);\n  return flag;\n};\nexport const third = (n: 0 | 1) => n + 1;\n`;
    const runInNode = (directory: string, call: string) =>
      spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", `import * as m from "./three.ts"; ${call};`],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "three.ts"), getModel("!flag"));
      expect(runInNode(directory, "m.first(1)").stderr).toContain("Error: first 1");
      expect(runInNode(directory, "m.second(false)").stderr).toContain("RangeError: second false");
      expect(runInNode(directory, "m.third(0); m.third(1)").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "three.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(
        '"first throws: first 1"\n[function |-> "first", arguments |-> <<1>>, at |-> "three.ts:1"]\n"second throws: second false"\n[function |-> "second", arguments |-> <<FALSE>>, at |-> "three.ts:5"]\n',
      );
      expect(result.stdout).not.toContain("third throws");
      expect(result.stdout).toContain('the second argument was:\n"first 1"');
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "three.ts"), getModel("false"));
      expect(runInNode(directory, "m.second(false); m.second(true)").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "three.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"first throws: first 1"');
      expect(result.stdout).not.toContain("second throws");
    });
  });

  describe("runs the eval string that only one argument of an export builds", () => {
    const getModel = (thrown: number) =>
      `export const pick = (code: 0 | 1 | 2) => {\n  const value = code === 2 ? (0, eval)("10 + " + code) : code;\n  if (value === ${thrown}) throw new Error("pick " + value);\n  return value;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import * as m from "./pick.ts"; m.pick(0); m.pick(1); m.pick(2);',
        ],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(12));
      expect(runInNode(directory).stderr).toContain("Error: pick 12");
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"pick throws: pick 12"');
      expect(result.stdout).not.toContain("tla-ts can't");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pick.ts"), getModel(13));
      expect(runInNode(directory).status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pick.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain("pick throws");
    });
  });

  describe("runs an eval that an export calls through a value it keeps", () => {
    const getModel = (thrown: number) =>
      `export const pick = (code: 0 | 1) => {\n  const runners = [eval];\n  const value = runners[0]("10 + " + code);\n  if (value === ${thrown}) throw new Error("pick " + value);\n  return value;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import * as m from "./keep.ts"; m.pick(0); m.pick(1);'],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "keep.ts"), getModel(11));
      expect(runInNode(directory).stderr).toContain("Error: pick 11");
      const result = runCli(directory, ["-strictThrows", "keep.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"pick throws: pick 11"');
      expect(result.stdout).not.toContain("tla-ts can't");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "keep.ts"), getModel(12));
      expect(runInNode(directory).status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "keep.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain("pick throws");
    });
  });

  describe("fails a check only where the engine raises a TypeError, a RangeError or a ReferenceError, and notes other throws", () => {
    const getModel = (missing: string) =>
      `export const parse = (text: "a" | "b") => {\n  if (text === "a") throw new TypeError("bad " + text);\n  return text;\n};\nexport const decode = (flag: boolean) => (flag ? JSON.parse("{") : 0);\nexport const read = (flag: boolean) => {\n  const value = (flag ? { x: 1 } : ${missing}) as { x: number };\n  return value.x;\n};\n`;
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import * as m from "./faults.ts";
          const calls = [() => m.parse("a"), () => m.parse("b"), () => m.decode(true), () => m.decode(false), () => m.read(true), () => m.read(false)];
          const thrown = calls.flatMap((call) => { try { call(); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } });
          console.log(JSON.stringify(thrown));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
    const NOTES = [
      '"parse throws (not a violation): bad a"',
      `"decode throws (not a violation): SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)"`,
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "faults.ts"), getModel("{ x: 2 }"));
      expect(getThrown(directory)).toBe(
        JSON.stringify([
          "TypeError: bad a",
          "SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)",
        ]),
      );
      const result = runCli(directory, ["faults.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "faults.ts"), getModel("undefined"));
      expect(JSON.parse(getThrown(directory))).toContain(
        "TypeError: Cannot read properties of undefined (reading 'x')",
      );
      const result = runCli(directory, ["faults.ts"]);
      expect(result.status).toBe(10);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain(
        `the second argument was:\n"TypeError: Cannot read properties of undefined (reading 'x')"`,
      );
    });

    it("fails on the program's own throw with -strictThrows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "faults.ts"), getModel("{ x: 2 }"));
      const result = runCli(directory, ["-strictThrows", "faults.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"parse throws: bad a"');
      expect(result.stdout).toContain('the second argument was:\n"bad a"');
    });
  });

  describe("calls a dual or a named function type's const by the signature it notes", () => {
    const getModel = (last: number) =>
      `type Bit = 0 | 1;\ninterface Compare<A> {\n  (self: A, that: A): -1 | 0 | 1;\n}\nconst dual = <F>(arity: number, body: (self: Bit, that: Bit) => number): F =>\n  ((...args: Bit[]) => (args.length >= arity ? body(args[0], args[1]) : (self: Bit) => body(self, args[0]))) as F;\nexport const add: {\n  (that: Bit): (self: Bit) => number;\n  (self: Bit, that: Bit): number;\n} = dual(2, (self: Bit, that: Bit) => {\n  if (self === 1 && that === ${last}) throw new Error("add " + self + that);\n  return self + that;\n});\nconst compare = (self: Bit, that: Bit): -1 | 0 | 1 => (self < that ? -1 : self > that ? 1 : 0);\nexport const Order: Compare<Bit> = compare;\n`;
    const NOTES = [
      "tla-ts calls add by its data-first signature (self: Bit, that: Bit): number, which dual dispatches to by its arity, 2",
      "tla-ts calls Order by its type's signature (self: Bit, that: Bit): 0 | 1 | -1",
    ];

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dual.ts"), getModel(2));
      expect(runNode(directory, "dual.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "dual.ts"]);
      expect(result.status).toBe(0);
      for (const note of NOTES) expect(result.stdout).toContain(note);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "dual.ts"), getModel(1));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { add } from "./dual.ts"; add(1, 1);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: add 11");
      const result = runCli(directory, ["-strictThrows", "dual.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTES[0]);
      expect(result.stdout).toContain('the second argument was:\n"add 11"');
    });
  });

  it("checks a program whose text holds TLA+ that binds a name the runtime defines", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "quoted.ts"),
      '// F(a) == LET L == 1 IN a\nif ([1, 2].length !== 2) throw new Error("length");\n',
    );
    expect(runNode(directory, "quoted.ts").status).toBe(0);
    const result = runCli(directory, ["quoted.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
  });

  it("reports a program file that doesn't exist instead of crashing", () => {
    const directory = copyFixtures("passing");
    const result = runCli(directory, ["missing.ts"]);
    expect(result.status).toBe(255);
    expect(result.stderr).toContain("TlaTypeScriptError: Can't read missing.ts");
    expect(result.stderr).not.toContain("tla-ts crashed");
  });

  it("reports a loop whose iterations repeat a state, which Node runs forever", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "endless.ts"),
      "export const shrink = (values: number[], size: number) => {\n  while (values.length > size) values.pop();\n  return values.length;\n};\n",
    );
    const result = runCli(directory, ["endless.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      'the second argument was:\n"A loop never ends: its iterations repeat a state"',
    );
  });

  it("checks the SMT solver's mix as a function that leaves the program's state as it was", () => {
    const directory = copyFixtures("passing");
    const hash = join(import.meta.dirname, "../../src/prover/smt/solver/hash.ts");
    writeFileSync(
      join(directory, "mix.ts"),
      `import { mkMix } from ${JSON.stringify(hash)};\nexport const mixOnce = (value: number) => mkMix(value, 1, 2);\n`,
    );
    const result = runCli(directory, ["mix.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("0 states generated, 0 distinct states found");
  });

  describe("stops where the spec binds an export's name again after it defines it", () => {
    const getModel = (name: string) =>
      `export const ${name} = (flag: boolean) => {\n  if (flag) throw new Error("${name} " + flag);\n  return 1;\n};\nexport const two = (flag: boolean) => {\n  if (flag) throw new Error("two " + flag);\n  return 2;\n};\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel("e1"));
      expect(runNode(directory, "pair.ts").status).toBe(0);
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).toBe(255);
      expect(result.stderr).toBe(
        "TlaTypeScriptError: tla-ts can't name e1 in TLA+, which the program's spec binds again after it defines it\n",
      );
      expect(result.stdout).not.toContain("Semantic errors");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel("one"));
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { one } from "./pair.ts"; one(true);'],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stderr).toContain("Error: one true");
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('"one throws: one true"');
    });
  });

  it("shows only the message of the first value that throws", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "shout.ts"),
      'export const shout = (loud: boolean): number => {\n  throw new Error(loud ? "loud \\u00e9" : "quiet");\n};\n',
    );
    const result = runCli(directory, ["-strictThrows", "shout.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain('"shout throws: quiet"');
    expect(result.stdout).not.toContain("can't show a string");
  });

  describe("calls a generic export with an iterable and a callback by the values its note states", () => {
    const getModel = (limit: number) =>
      `export const count = <A>(self: Iterable<A>, predicate: (a: A) => boolean): number => {\n  let found = 0;\n  for (const a of self) if (predicate(a)) found += 1;\n  if (found === ${limit}) throw new Error("count " + found);\n  return found;\n};\n`;
    const NOTE =
      "tla-ts calls count with A := {0, 1, 2}; iterables as arrays up to length 3; callbacks as tables of their first argument";
    // Every message that count throws in Node over those values, in order.
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { count } from "./count.ts";
          const values = [0, 1, 2];
          const arrays = [0, 1, 2, 3].flatMap((length) => Array.from({ length: 3 ** length }, (_, code) => Array.from({ length }, (_, index) => Math.floor(code / 3 ** index) % 3)));
          const tables = Array.from({ length: 8 }, (_, code) => values.map((value) => Math.floor(code / 2 ** value) % 2 === 1));
          const thrown = new Set();
          for (const array of arrays) for (const table of tables) {
            try { count(array, (key) => table[values.indexOf(key)]); } catch (error) { thrown.add(error.message); }
          }
          console.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "count.ts"), getModel(4));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["-strictThrows", "count.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "count.ts"), getModel(3));
      expect(getThrown(directory)).toBe('["count 3"]');
      const result = runCli(directory, ["-strictThrows", "count.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"count throws: count 3"');
    });
  });

  describe("calls an export with a callback of no argument by each value it returns", () => {
    const getModel = (limit: number) =>
      `export const orElse = (value: 0 | 1 | undefined, fallback: () => 0 | 1 | 2): number => {\n  const result = value === undefined ? fallback() : value;\n  if (result === ${limit}) throw new Error("fallback " + result);\n  return result;\n};\n`;
    const NOTE = "tla-ts calls orElse with callbacks as tables of no argument";
    // Every message that orElse throws in Node over those values.
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { orElse } from "./lazy.ts";
          const thrown = new Set();
          for (const value of [0, 1, undefined]) for (const result of [0, 1, 2]) {
            try { orElse(value, () => result); } catch (error) { thrown.add(error.message); }
          }
          console.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "lazy.ts"), getModel(3));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["-strictThrows", "lazy.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`${NOTE}\n`);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "lazy.ts"), getModel(2));
      expect(getThrown(directory)).toBe('["fallback 2"]');
      const result = runCli(directory, ["-strictThrows", "lazy.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(`${NOTE}\n`);
      expect(result.stdout).toContain('"orElse throws: fallback 2"');
    });
  });

  describe("calls a generic export with smaller values where its argument lists are too many", () => {
    const getModel = (limit: number) =>
      `export const pair = <A, B>(xs: Iterable<A>, ys: Iterable<B>, f: (a: A) => B): number => {\n  let found = 0;\n  for (const x of xs) for (const y of ys) if (f(x) === y) found += 1;\n  if (found === ${limit}) throw new Error("pair " + found);\n  return found;\n};\n`;
    const NOTE =
      "tla-ts calls pair with A := {0, 1}; B := {0, 1}; iterables as arrays up to length 2; callbacks as tables of their first argument";
    // Every message that pair throws in Node over those values.
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { pair } from "./pair.ts";
          const values = [0, 1];
          const arrays = [[], [0], [1], [0, 0], [0, 1], [1, 0], [1, 1]];
          const tables = [[0, 0], [0, 1], [1, 0], [1, 1]];
          const thrown = new Set();
          for (const xs of arrays) for (const ys of arrays) for (const table of tables) {
            try { pair(xs, ys, (key) => table[values.indexOf(key)]); } catch (error) { thrown.add(error.message); }
          }
          console.log(JSON.stringify([...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel(5));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "pair.ts"), getModel(4));
      expect(getThrown(directory)).toBe('["pair 4"]');
      const result = runCli(directory, ["-strictThrows", "pair.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"pair throws: pair 4"');
    });
  });

  describe("checks each export with the array lengths that fit its argument lists", () => {
    const getModel = (offset: number) =>
      `type Rows<A> = readonly (readonly A[])[];\nexport const height = <A>(rows: Rows<A>) => {\n  if (rows.length === ${2 + offset}) throw new Error("height " + rows.length);\n  return rows.length;\n};\nexport const total = <A>(first: Rows<A>, second: Rows<A>, third: Rows<A>) => {\n  const size = first.length + second.length + third.length;\n  if (size === ${3 + offset}) throw new Error("total " + size);\n  return size;\n};\n`;
    const runInNode = (directory: string, call: string) =>
      spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", `import { height, total } from "./rows.ts"; ${call}`],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node at both limits", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "rows.ts"), getModel(1));
      expect(
        runInNode(directory, "console.log(height([[0], [1]]), total([[0]], [[0]], [[0]]));").stdout,
      ).toBe("2 3\n");
      const result = runCli(directory, ["-strictThrows", "rows.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls height with A := {0, 1}; arrays up to length 2",
      );
      expect(result.stdout).toContain("tla-ts calls total with A := {0}; arrays up to length 1");
    });

    it("reports both throws that Node reaches at those limits", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "rows.ts"), getModel(0));
      expect(runInNode(directory, "height([[0], [1]]);").stderr).toContain("Error: height 2");
      expect(runInNode(directory, "total([[0]], [[0]], [[0]]);").stderr).toContain(
        "Error: total 3",
      );
      const result = runCli(directory, ["-strictThrows", "rows.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"height throws: height 2"');
      expect(result.stdout).toContain('"total throws: total 3"');
    });
  });

  describe("calls an export with a value that the module's constructor makes", () => {
    const getModel = (limit: number) =>
      `export interface Cents {\n  readonly amount: number;\n  pipe(): unknown;\n}\nexport const make = (amount: number): Cents => {\n  if (amount < 0) throw new RangeError("negative " + amount);\n  return { amount, pipe: () => amount };\n};\nexport const fromBig = (amount: bigint): Cents => make(Number(amount));\nexport const half = (self: Cents): number => {\n  if (self.amount % 2 === 1 && self.amount > ${limit}) throw new Error("odd " + self.amount);\n  return self.amount / 2;\n};\n`;
    const NOTE = "tla-ts calls half with Cents := make(amount), fromBig(amount)";
    // Every message that half throws in Node over those values, in order.
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { make, fromBig, half } from "./cents.ts";
          const values = [-3, -2, -1, 0, 1, 2, 3].flatMap((amount) => [() => make(amount), () => fromBig(BigInt(amount))]).flatMap((construct) => { try { return [construct()]; } catch { return []; } });
          const thrown = new Set();
          for (const value of values) { try { half(value); } catch (error) { thrown.add(error.message); } }
          console.log(JSON.stringify([values.length, ...thrown]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cents.ts"), getModel(3));
      expect(getThrown(directory)).toBe("[8]");
      const result = runCli(directory, ["-strictThrows", "cents.ts"]);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"make throws: negative -3"');
      expect(result.stdout).not.toContain("half throws");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cents.ts"), getModel(1));
      expect(getThrown(directory)).toBe('[8,"odd 3"]');
      const result = runCli(directory, ["-strictThrows", "cents.ts"]);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain('"half throws: odd 3"');
    });
  });

  describe("calls an export with the values that an imported module's constructor makes of an object with methods", () => {
    const COUNTER =
      "export interface Counter<A> {\n  readonly label: A;\n  next(): number;\n}\nexport const make = <A>(label: A, start: 0 | 1): Counter<A> => {\n  let count = start;\n  return { label, next: () => (count += 1) };\n};\n";
    const getModel = (first: number) =>
      `import * as Counter from "./counter.ts";\nexport const advance = (counter: Counter.Counter<string>): number => {\n  const first = counter.next();\n  const step = counter.next() - first;\n  const found = (counter.label === "b" && first === ${first} ? undefined : { step }) as { step: number };\n  return found.step;\n};\n`;
    const NOTE = "tla-ts calls advance with Counter<string> := Counter.make(label, start)";
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { make } from "./counter.ts";
          import { advance } from "./advance.ts";
          const thrown = ["", "a", "b"].flatMap((label) => [0, 1].flatMap((start) => { try { advance(make(label, start)); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } }));
          console.log(JSON.stringify(thrown));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
    const writeModel = (first: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{"type":"module"}');
      writeFileSync(join(directory, "counter.ts"), COUNTER);
      writeFileSync(join(directory, "advance.ts"), getModel(first));
      return directory;
    };

    it("agrees with Node", () => {
      const directory = writeModel(3);
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["advance.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModel(2);
      const fault = "TypeError: Cannot read properties of undefined (reading 'step')";
      expect(getThrown(directory)).toBe(JSON.stringify([fault]));
      const result = runCli(directory, ["advance.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("calls an export of an unknown parameter with one value of each kind", () => {
    const getModel = (guard: string) =>
      `export const count = (value: unknown) =>\n  typeof value === "object"${guard} ? Object.keys(value as object).length : 0;\n`;
    const NOTE = 'tla-ts calls count with unknown := undefined, null, 0, "", true, {}, []';
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { count } from "./count.ts";
          const thrown = [undefined, null, 0, "", true, {}, []].flatMap((value) => { try { count(value); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } });
          console.log(JSON.stringify(thrown));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "count.ts"), getModel(" && value !== null"));
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["count.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "count.ts"), getModel(""));
      const fault = "TypeError: Cannot convert undefined or null to object";
      expect(getThrown(directory)).toBe(JSON.stringify([fault]));
      const result = runCli(directory, ["count.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(NOTE);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("spreads a rest parameter's list into a call's arguments, as Node's caller does", () => {
    const getModel = (length: number) =>
      `export const count = (first: "" | "a", ...rest: (0 | 1)[]) => {\n  const found = (rest.length === ${length} && rest.every((value) => value === 1) ? undefined : { rest }) as { rest: unknown[] };\n  return first.length + found.rest.length;\n};\n`;
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { count } from "./rest.ts";
          const lists = [[]];
          for (let length = 1; length <= 3; length += 1) lists.push(...lists.filter((list) => list.length === length - 1).flatMap((list) => [[...list, 0], [...list, 1]]));
          const thrown = ["", "a"].flatMap((first) => lists.flatMap((list) => { try { count(first, ...list); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } }));
          console.log(JSON.stringify([lists.length, ...new Set(thrown)]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "rest.ts"), getModel(4));
      expect(getThrown(directory)).toBe("[15]");
      const result = runCli(directory, ["rest.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "rest.ts"), getModel(3));
      const fault = "TypeError: Cannot read properties of undefined (reading 'rest')";
      expect(getThrown(directory)).toBe(JSON.stringify([15, fault]));
      const result = runCli(directory, ["rest.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });

    it.each([
      ["t.length !== 2", "[]"],
      ["t[0] === 1 && t[1] === 0", '["pair"]'],
    ])(
      "spreads a tuple rest parameter by position, as Node does where it throws on %s",
      (condition, thrown) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "rest.ts"),
          `export const pair = (...t: [0 | 1, 0 | 1]) => {\n  if (${condition}) throw new Error("pair");\n  return t[0] + t[1];\n};\n`,
        );
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `import { pair } from "./rest.ts";
          const thrown = [[0, 0], [0, 1], [1, 0], [1, 1]].flatMap((list) => { try { pair(...list); return []; } catch (error) { return [error.message]; } });
          console.log(JSON.stringify(thrown));`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stdout.trim()).toBe(thrown);
        const result = runCli(directory, ["-strictThrows", "rest.ts"]);
        expect(result.status).toBe(thrown === "[]" ? 0 : 10);
        expect(result.stdout).toContain(
          thrown === "[]"
            ? "Model checking completed. No error has been found."
            : '"pair throws: pair"',
        );
      },
    );

    it.each([
      ["tail[1] === 2", "[]"],
      ["tail[1] === 1", '["sum"]'],
    ])(
      "lists a rest parameter after a parameter of its element type, as Node does where it throws on %s",
      (condition, thrown) => {
        const directory = copyFixtures("passing");
        writeFileSync(
          join(directory, "rest.ts"),
          `export const sum = (head: 0 | 1, ...tail: [0 | 1, 0 | 1]) => {\n  if (head === 1 && tail[0] === 1 && ${condition}) throw new Error("sum");\n  return head + tail[0] + tail[1];\n};\n`,
        );
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `import { sum } from "./rest.ts";
          const bits = [0, 1];
          const thrown = bits.flatMap((head) => bits.flatMap((first) => bits.flatMap((second) => { try { sum(head, first, second); return []; } catch (error) { return [error.message]; } })));
          console.log(JSON.stringify(thrown));`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stdout.trim()).toBe(thrown);
        const result = runCli(directory, ["-strictThrows", "rest.ts"]);
        expect(result.status).toBe(thrown === "[]" ? 0 : 10);
        expect(result.stdout).toContain(
          thrown === "[]"
            ? "Model checking completed. No error has been found."
            : '"sum throws: sum"',
        );
      },
    );

    it("stops at a rest parameter whose elements it can't list, though the module builds the list", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "rest.ts"),
        "export const tuple = <T extends ReadonlyArray<any>>(...t: T): T => t;\n",
      );
      const result = runCli(directory, ["rest.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts calls no tuple: its parameter t takes values it can't list: any isn't finite",
      );
    });
  });

  describe("notes an engine's error that the function's JSDoc says it throws, and fails on another", () => {
    const getModel = (documentation: string) =>
      `${documentation}\nexport const divide = (a: bigint, b: bigint) => a / b;\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", 'import { divide } from "./divide.ts"; divide(1n, 0n);'],
        { cwd: directory, encoding: "utf8" },
      );

    it.each([
      ["a sentence", "/**\n * Divides a by b.\n *\n * Throws a `RangeError` when b is 0n.\n */"],
      ["a @throws tag", "/**\n * @throws {RangeError} when b is 0n\n */"],
    ])("agrees with Node where %s documents it", (_kind, documentation) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "divide.ts"), getModel(documentation));
      expect(runInNode(directory).stderr).toContain("RangeError: Division by zero");
      const result = runCli(directory, ["divide.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        '"divide throws (not a violation): RangeError: Division by zero"',
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "divide.ts"),
        getModel("/**\n * @throws {TypeError} when a isn't a bigint\n */"),
      );
      expect(runInNode(directory).stderr).toContain("RangeError: Division by zero");
      const result = runCli(directory, ["divide.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('the second argument was:\n"RangeError: Division by zero"');
    });

    it("fails on any error where a @throws {never} tag says the function throws none", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "divide.ts"),
        '/**\n * @throws {never}\n */\nexport const divide = (a: bigint, b: bigint) => {\n  if (b === 0n) throw new Error("can\'t divide by zero");\n  return a / b;\n};\n',
      );
      expect(runInNode(directory).stderr).toContain("Error: can't divide by zero");
      const result = runCli(directory, ["divide.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(
        '"divide throws: can\'t divide by zero"\n[ function |-> "divide",\n  arguments |-> <<[bigint |-> -3], [bigint |-> 0]>>,\n  at |-> "divide.ts:4" ]',
      );
      expect(result.stdout).toContain('the second argument was:\n"can\'t divide by zero"');
    });
  });

  describe("notes where a function returns a value outside its declared return type", () => {
    const getReturned = (directory: string, file: string, call: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import * as module from "./${file}"; console.log(JSON.stringify(module.${call}) ?? "undefined");`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it.each([
      [
        "first.ts",
        "export const first = (xs: string[]): string => xs[0];\n",
        "first([])",
        "undefined",
        '"first returns undefined, outside its declared return type string"',
      ],
      [
        "point.ts",
        "export interface Point { x: number; y: number }\nexport const point = (x: number): Point => ({ x }) as Point;\n",
        "point(-3)",
        '{"x":-3}',
        '"point returns an object, outside its declared return type Point"',
      ],
      [
        "pick.ts",
        'export const pick = (x: string): "a" | "b" => x as "a" | "b";\n',
        'pick("")',
        '""',
        '"pick returns \\"\\", outside its declared return type \\"a\\" | \\"b\\""',
      ],
      [
        "first.js",
        "/** @param {string[]} xs @returns {string} */\nexport const first = (xs) => xs[0];\n",
        "first([])",
        "undefined",
        '"first returns undefined, outside its declared return type string"',
      ],
    ])("agrees with Node on %s", (file, source, call, returned, shown) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), source);
      expect(getReturned(directory, file, call)).toBe(returned);
      const result = runCli(directory, [file]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(shown);
    });

    const CHANNEL = `const TypeId = "~channel";
export interface Variance<Out, Done> {
  readonly _Out: (_: never) => Out;
  readonly _OutDone: (_: never) => Done;
}
export interface Channel<Out, Done> {
  readonly [TypeId]: Variance<Out, Done>;
}
const ChannelProto = { [TypeId]: { _Out: (value: never) => value } };
export const channel = (tag: "a" | "b"): Channel<string, number> =>
  Object.assign(Object.create(ChannelProto), { tag });
`;

    it.each([
      [
        "channel.ts",
        CHANNEL,
        "channel",
        '"_OutDone" in channel("a")["~channel"]',
        "false",
        '"channel returns an object, outside its declared return type Channel<string, number>"',
      ],
      [
        "logger.ts",
        `const TypeId = "~logger";
export interface Logger {
  readonly [TypeId]: typeof TypeId;
  log(message: string): string;
}
const LoggerProto = {
  [TypeId]: { _Message: (value: unknown) => value },
  log(message: string) {
    return message;
  },
};
export const logger = (prefix: "a" | "b"): Logger => Object.assign(Object.create(LoggerProto), { prefix });
`,
        "logger",
        'typeof logger("a")["~logger"]',
        "object",
        '"logger returns an object, outside its declared return type Logger"',
      ],
      [
        "bytes.ts",
        `const TypeId = "~brand";
export interface Brand<in out Key extends string> {
  readonly [TypeId]: { readonly [K in Key]: Key };
}
export type Bytes = bigint & Brand<"Bytes">;
export const bytes = (count: 1 | 2): Bytes => BigInt(count) as Bytes;
`,
        "bytes",
        'typeof bytes(1) + " " + ("~brand" in Object(bytes(1)))',
        "bigint false",
        '"bytes returns a BigInt, outside its declared return type Bytes"',
      ],
    ])(
      "notes %s, whose prototype or cast leaves its declared type unmet",
      (file, source, imported, probe, probed, shown) => {
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, file), source);
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `import { ${imported} } from "./${file}"; console.log(${probe});`,
          ],
          { cwd: directory, encoding: "utf8" },
        );
        expect(node.stdout.trim()).toBe(probed);
        const result = runCli(directory, [file]);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(shown);
      },
    );

    it("fails a function that reads a property its type declares but its value lacks", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "channel.ts"),
        `${CHANNEL}export const done = (tag: "a" | "b"): number => channel(tag)["~channel"]._OutDone(undefined as never);\n`,
      );
      const result = runCli(directory, ["channel.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain('"done throws: TypeError');
    });

    it("passes a function whose declared return type allows what it returns", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "kept.ts"),
        `export class Counter {
  count = 0;
  get double(): number { return this.count * 2; }
}
export type Tree = { value: number; children: Tree[] };
export const maybe = (xs: string[]): string | undefined => xs[0];
export const counter = (count: number): Counter => Object.assign(new Counter(), { count });
export const leaf = (value: number): Tree => ({ value, children: [{ value, children: [] }] });
export const pair = (x: string): [string, ...number[]] => [x, x.length];
export const table = (x: string): Map<string, number> => new Map([[x, 1]]);
export const same = <T>(x: T): T => x;
`,
      );
      const result = runCli(directory, ["kept.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("passes a primitive that its declared object type allows", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "primitive.ts"),
        `export const loose = (value: number): {} => value;
export const present = <A>(value: A): NonNullable<A> | undefined => value ?? undefined;
export const letters = (text: string): Iterable<string> => text;
export const sized = (text: string): { readonly length: number } => text;
export const boxed = (flag: boolean): Object => flag;
`,
      );
      const result = runCli(directory, ["primitive.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("passes a value that a type predicate refines", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "maybe.ts"),
        `export class None {
  readonly tag = "none";
}
export class Some<A> {
  readonly tag = "some";
  readonly value: A;
  constructor(value: A) {
    this.value = value;
  }
}
export type Maybe<A> = None | Some<A>;
export const refine = <A, B extends A>(self: A, refinement: (a: A) => a is B): Maybe<B> =>
  refinement(self) ? new Some(self) : new None();
export const flatten = <A>(self: Maybe<Maybe<A>>): Maybe<A> => (self instanceof Some ? self.value : self);
`,
      );
      const result = runCli(directory, ["maybe.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("type predicates as the type tests they declare");
    });

    it("keeps a missing property out of what a type predicate declares", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "named.ts"),
        `export interface Named {
  readonly name: string;
}
export const describe = (
  value: 1 | 2,
  isNamed: (value: 1 | 2) => value is (1 | 2) & Named,
): "anonymous" => (isNamed(value) ? "named" : "anonymous") as "anonymous";
`,
      );
      const result = runCli(directory, ["named.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("type predicates as the type tests they declare");
      expect(result.stdout).not.toContain("outside its declared return type");
    });

    it("checks a type that two return types reach through different recursive paths", () => {
      const directory = copyFixtures("passing");
      const source = `export interface Left {
  readonly right: Right;
}
export interface Right {
  readonly left: Left;
  readonly size: number;
}
export const left = (size: 1 | 2): Left => ({ right: { left: { right: size }, size } }) as unknown as Left;
export const right = (size: 1 | 2): Right => ({ left: size, size }) as unknown as Right;
`;
      writeFileSync(join(directory, "pair.ts"), source);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { left, right } from "./pair.ts"; console.log(typeof left(1).right.left, typeof right(1).left);',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe("object number");
      const result = runCli(directory, ["pair.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        '"right returns an object, outside its declared return type Right"',
      );
      expect(result.stdout).not.toContain("left returns");
    });

    it("checks a type predicate next to a state variable named TypeTerm", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "named.ts"),
        `export interface Named {
  readonly name: string;
}
export const describe = (
  value: 1 | 2,
  isNamed: (value: 1 | 2) => value is (1 | 2) & Named,
): "anonymous" => (isNamed(value) ? "named" : "anonymous") as "anonymous";
let TypeTerm = 0;
export const bump = (): Named => {
  if (TypeTerm > 0) throw new RangeError("count " + TypeTerm);
  TypeTerm += 1;
  return { name: "x" };
};
`,
      );
      const result = runCli(directory, ["named.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("type predicates as the type tests they declare");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });
  });

  describe("checks what an async function's promise settles to, as a call's outcome", () => {
    const getSettled = (directory: string, file: string, call: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import * as module from "./${file}"; module.${call}.then((value) => console.log(JSON.stringify(value) ?? "undefined"), (error) => console.log(String(error)));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it.each([
      [
        "initials.ts",
        'export async function initials(name: string): Promise<string> {\n  return name.split(" ").map((part) => part[0].toUpperCase()).join("");\n}\n',
        'initials("")',
        "TypeError: Cannot read properties of undefined (reading 'toUpperCase')",
        10,
        '"initials rejects: TypeError: Cannot read properties of undefined (reading \'toUpperCase\')"\n[function |-> "initials", arguments |-> <<"">>, at |-> "initials.ts:1"]',
      ],
      [
        "first.ts",
        "export const first = async (xs: string[]): Promise<string> => xs[0];\n",
        "first([])",
        "undefined",
        0,
        '"first resolves to undefined, outside its declared return type Promise<string>"',
      ],
      [
        "shout.ts",
        "export const shout = async (load: (id: 1 | 2) => Promise<string | undefined>): Promise<string> => {\n  const name = await load(1);\n  return name.toUpperCase();\n};\n",
        "shout(async () => undefined)",
        "TypeError: Cannot read properties of undefined (reading 'toUpperCase')",
        10,
        '"shout rejects: TypeError: Cannot read properties of undefined (reading \'toUpperCase\')"\n[ function |-> "shout",\n  arguments |-> <<[promised |-> [callback |-> <<Undefined, Undefined>>]]>>,\n  at |-> "shout.ts:1" ]',
      ],
      [
        "settle.ts",
        "export const settle = async <T>(load: () => Promise<T | undefined>): Promise<string> => String((await load()).valueOf());\n",
        "settle(async () => undefined)",
        "TypeError: Cannot read properties of undefined (reading 'valueOf')",
        10,
        '"settle rejects: TypeError: Cannot read properties of undefined (reading \'valueOf\')"\n[ function |-> "settle",\n  arguments |-> <<[promised |-> [callback |-> (Undefined :> Undefined)]]>>,\n  at |-> "settle.ts:1" ]',
      ],
    ])("agrees with Node on %s", (file, source, call, settled, status, shown) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), source);
      expect(getSettled(directory, file, call)).toBe(settled);
      const result = runCli(directory, [file]);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(shown);
    });

    it("passes an async function whose promise settles as its type says, or stays pending", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "kept.ts"),
        `export async function double(xs: (0 | 1)[]): Promise<number> {
  const parts = await Promise.all(xs.map(async (x) => x * 2));
  return parts.reduce((sum, part) => sum + part, 0);
}
export async function stalled(): Promise<string> {
  await new Promise(() => {});
  return "done";
}
export async function refuse(flag: boolean): Promise<void> {
  if (flag) throw new Error("refused");
}
`,
      );
      const result = runCli(directory, ["kept.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('"refuse rejects (not a violation): refused"\n');
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });
  });

  describe("checks each public method of an exported class as a step of one instance", () => {
    const getModel = (undo: string) =>
      `export class History {
  private entries: string[] = [];
  private index = 0;
  push(entry: "a" | "b"): void {
    if (this.entries.length === 2) this.entries.shift();
    this.entries.push(entry);
    this.index = this.entries.length - 1;
  }
  undo(): void {
    if (${undo}) this.index -= 1;
  }
  current(): string {
    return this.entries.length === 0 ? "" : this.entries[this.index].toUpperCase();
  }
}
`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { History } from "./history.ts"; const history = new History(); history.push("a"); history.undo(); history.current();',
        ],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node where a method throws a TypeError after other calls", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "history.ts"), getModel("this.index >= 0"));
      const fault = "TypeError: Cannot read properties of undefined (reading 'toUpperCase')";
      expect(runInNode(directory).stderr).toContain(fault);
      const result = runCli(directory, ["history.ts"]);
      expect(result.status).toBe(14);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
      expect(result.stdout).toContain("State 3: <History_undo line ");
      expect(result.stdout).toContain('History$this = [index |-> -1, entries |-> <<"a">>]');
    });

    it("passes a class whose methods keep its instance consistent", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "history.ts"), getModel("this.index > 0"));
      expect(runInNode(directory).status).toBe(0);
      const result = runCli(directory, ["history.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    const getBag = (refused: string) =>
      `export class Bag {
  private items: number[] = [];
  private limit: number;
  constructor(limit: 0 | 1 | 2) {
    if (${refused}) throw new RangeError("limit must be positive");
    this.limit = limit;
  }
  add(item: 1 | 2): void {
    if (this.items.length < this.limit) this.items.push(item);
  }
}
`;

    it("starts a state for each argument list its constructor accepts", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bag.ts"), getBag("limit === 0"));
      const result = runCli(directory, ["bag.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Finished computing initial states: 2 distinct states");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("leaves out an optional parameter of its constructor, and calls no method of a class whose required one it can't list", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "options.ts"),
        `export class Counter {
  private count = 0;
  private limit: number;
  constructor(limit: 1 | 2, options?: {}) {
    this.limit = options === undefined ? limit : limit;
  }
  bump(): void {
    if (this.count < this.limit) this.count += 1;
  }
}
export class Logger {
  private lines = 0;
  constructor(options: {}) {
    this.lines = options === undefined ? 0 : 0;
  }
  log(): void {
    if (this.lines < 1) this.lines += 1;
  }
}
`,
      );
      const result = runCli(directory, ["options.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls new Counter without options: {} isn't finite: use a union of literals, or records, tuples, and sets of them\ntla-ts calls no Logger.log: tla-ts can't choose every value of the parameter options of new Logger: {} isn't finite: use a union of literals, or records, tuples, and sets of them\n",
      );
      expect(result.stdout).toContain("5 distinct states found");
    });

    it("calls no method of a class whose constructor takes a value that only the loaded module builds", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "issues.ts"),
        `export class Issue {
  readonly code: number;
  private constructor(code: number) {
    this.code = code;
  }
  static of(code: number): Issue {
    return new Issue(code);
  }
}
export class Report {
  private issue: Issue;
  constructor(issue: Issue) {
    this.issue = issue;
  }
  getCode(): number {
    return this.issue.code;
  }
}
export class Draft {
  private count = 0;
  constructor(issue?: Issue) {
    this.count = issue === undefined ? 0 : 1;
  }
  bump(): void {
    if (this.count < 2) this.count += 1;
  }
}
`,
      );
      const result = runCli(directory, ["issues.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls new Draft without issue: only the loaded module can build Issue := new Issue(code), Issue.of(code)\ntla-ts calls no Report.getCode: tla-ts can't choose every value of the parameter issue of new Report: only the loaded module can build Issue := new Issue(code), Issue.of(code)\n",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("calls no method of a class whose constructor takes a callback, which only the loaded module builds", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "relays.ts"),
        `export class Relay {
  private count = 0;
  private run: (event: 0 | 1) => boolean;
  constructor(run: (event: 0 | 1) => boolean) {
    this.run = run;
  }
  send(): void {
    if (this.run(0) && this.count < 1) this.count += 1;
  }
}
export class Timer {
  private ticks = 0;
  private onTick: ((tick: 0 | 1) => boolean) | undefined;
  constructor(onTick?: (tick: 0 | 1) => boolean) {
    this.onTick = onTick;
  }
  tick(): void {
    if (this.ticks < 1) this.ticks += 1;
    this.onTick?.(1);
  }
}
`,
      );
      const result = runCli(directory, ["relays.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls new Timer without onTick: only the loaded module can build callbacks as tables of their first argument\ntla-ts calls no Relay.send: tla-ts can't choose every value of the parameter run of new Relay: only the loaded module can build callbacks as tables of their first argument\n",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("checks a class whose constructor takes no chosen argument beside a function that takes an instance", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "boxes.ts"),
        `export class Box {
  value: 0 | 1;
  constructor(value: 0 | 1) {
    this.value = value;
  }
}
export const read = (box: Box): number => box.value;
export class Timer {
  private ticks = 0;
  constructor(onTick?: (tick: 0 | 1) => boolean) {}
  tick(): void {
    if (this.ticks < 1) this.ticks += 1;
  }
}
`,
      );
      const result = runCli(directory, ["boxes.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        "tla-ts calls new Timer without onTick: only the loaded module can build callbacks as tables of their first argument\ntla-ts calls read with Box := new Box(value)\n",
      );
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("fails where an async method rejects with a fault after another step, as Node does", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "pool.ts"),
        `export class Pool {
  private items: { size: number }[] = [];
  async add(): Promise<void> {
    if (this.items.length < 1) this.items.push({ size: 1 });
  }
  async last(): Promise<number> {
    return this.items.length === 1 ? this.items[1].size : 0;
  }
}
`,
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(
        spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            'import { Pool } from "./pool.ts"; const pool = new Pool(); await pool.add(); await pool.last();',
          ],
          { cwd: directory, encoding: "utf8" },
        ).stderr,
      ).toContain(fault);
      const result = runCli(directory, ["pool.ts"]);
      expect(result.stdout).not.toContain("tla-ts calls no Pool");
      expect(result.status).toBe(14);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
      expect(result.stdout).toContain("Pool$this = [items |-> <<[size |-> 1]>>]");
    });

    it("fails where its constructor throws a fault for one argument, as Node does", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "gauge.ts"),
        `export class Gauge {
  private level: number;
  constructor(scale: 1 | 2) {
    const units: Record<number, { size: number }> = { 1: { size: 10 } };
    this.level = units[scale].size;
  }
  raise(): void {
    if (this.level < 11) this.level += 1;
  }
}
`,
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(
        spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            'import { Gauge } from "./gauge.ts"; new Gauge(1); new Gauge(2);',
          ],
          { cwd: directory, encoding: "utf8" },
        ).stderr,
      ).toContain(fault);
      const result = runCli(directory, ["gauge.ts"]);
      expect(result.status).toBe(10);
      const lines = result.stdout.split("\n");
      expect(lines.filter((line) => line === `"new Gauge throws: ${fault}"`)).toHaveLength(1);
      expect(
        lines.filter((line) => line === '[function |-> "new Gauge", arguments |-> <<2>>]'),
      ).toHaveLength(1);
      expect(result.stdout).toContain(
        `"new Gauge throws: ${fault}"\n[function |-> "new Gauge", arguments |-> <<2>>]`,
      );
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });

    it("fails with -strictThrows where its constructor throws for any argument", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bag.ts"), getBag("limit === 0"));
      const result = runCli(directory, ["-strictThrows", "bag.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(
        '"new Bag throws: limit must be positive"\n[function |-> "new Bag", arguments |-> <<0>>]',
      );
    });

    it("fails where every call of its constructor throws", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "bag.ts"), getBag("limit >= 0"));
      const result = runCli(directory, ["bag.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't call a method of Bag, as every call of new Bag throws",
      );
    });
  });

  describe("prints a GitHub annotation for each failing export with -github", () => {
    it("points at the export's own file and line, through a re-export", () => {
      const directory = copyFixtures("passing");
      mkdirSync(join(directory, "lib"));
      writeFileSync(
        join(directory, "lib", "first.ts"),
        "\nexport const first = (xs: string[]): number => xs[0].length;\n",
      );
      writeFileSync(
        join(directory, "entry.ts"),
        'export { first } from "./lib/first.ts";\nexport const shout = (text: string) => `${text.toUpperCase()}, now`;\n',
      );
      const result = runCli(directory, ["-github", "entry.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout.split("\n").filter((line) => line.startsWith("::"))).toEqual([
        "::error file=lib/first.ts,line=2,title=tla-ts%3A first::first throws: TypeError: Cannot read properties of undefined (reading 'length')%0AArguments: <<<<>>>>",
      ]);
    });

    it("points at a spec that stops without a failing export", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "broken.ts"), "export const broken = (x: string) => x +;\n");
      const result = runCli(directory, ["-github", "broken.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout.split("\n").filter((line) => line.startsWith("::"))).toEqual([
        `::error file=broken.ts,title=tla-ts::tla-ts stops with exit status ${result.status}. The job log has its output.`,
      ]);
    });

    it("prints none for a spec that passes", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "same.ts"), "export const same = (x: string): string => x;\n");
      const result = runCli(directory, ["-github", "same.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain("::error");
    });
  });

  describe("checks a module without state whose function changes only its argument, without a deadlock", () => {
    const getModel = (length: number) =>
      `export const push = (items: number[], item: 0 | 1): void => {\n  items.push(item);\n  const last = (items.length === ${length} && item === 1 ? undefined : { item }) as { item: number };\n  last.item += 1;\n};\n`;
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { push } from "./push.ts";
          const values = [-3, -2, -1, 0, 1, 2, 3];
          const lists = [[]];
          for (let length = 1; length <= 3; length += 1) lists.push(...lists.filter((list) => list.length === length - 1).flatMap((list) => values.map((value) => [...list, value])));
          const thrown = lists.flatMap((list) => [0, 1].flatMap((item) => { try { push([...list], item); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } }));
          console.log(JSON.stringify([lists.length, ...new Set(thrown)]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "push.ts"), getModel(5));
      expect(getThrown(directory)).toBe("[400]");
      const result = runCli(directory, ["push.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "push.ts"), getModel(4));
      const fault = "TypeError: Cannot read properties of undefined (reading 'item')";
      expect(getThrown(directory)).toBe(JSON.stringify([400, fault]));
      const result = runCli(directory, ["push.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("notes a program's own throw in a later call of a check that changes the module's state", () => {
    const getModel = (thrown: string) =>
      `const createMemo = () => new Map<number, number>();\nconst memo = createMemo();\nexport const square = (n: 0 | 1 | 2) => {\n  memo.set(n, n * n);\n  if (n === 2) ${thrown};\n  return n * n;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { square } from "./memo.ts"; square(0); square(1); square(2);',
        ],
        { cwd: directory, encoding: "utf8" },
      );

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "memo.ts"), getModel('throw new Error("two " + memo.size)'));
      expect(runInNode(directory).stderr).toContain("Error: two 3");
      const result = runCli(directory, ["memo.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('"square throws (not a violation): two 1"');
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "memo.ts"),
        getModel("return (undefined as unknown as { size: number }).size"),
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(runInNode(directory).stderr).toContain(fault);
      const result = runCli(directory, ["memo.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("counts a program's own throw in a step or a check of a model with state as no violation", () => {
    const getModel = (full: string) =>
      `export const stop = () => process.exit();\nlet count = 0;\nexport const bump = (by: 0 | 1) => {\n  if (count >= 2) ${full};\n  count += by;\n};\nexport const read = (n: 0 | 1) => {\n  if (n === 1 && count === 2) throw new Error("read " + count);\n  return count;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { bump, read } from "./counter.ts";
          bump(1); bump(1);
          for (const call of [() => read(1), () => bump(1)]) { try { call(); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "counter.ts"), getModel('throw new Error("full " + count)'));
      expect(runInNode(directory)).toBe("Error: read 2\nError: full 2\n");
      const result = runCli(directory, ["counter.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("3 distinct states found");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "counter.ts"),
        getModel("return (undefined as unknown as { n: number }).n"),
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'n')";
      expect(runInNode(directory)).toBe(`Error: read 2\n${fault}\n`);
      const result = runCli(directory, ["counter.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(
        `the second argument was:\n"bump throws: ${fault} (arguments <<0>>, at counter.ts:3)"`,
      );
    });
  });

  describe("calls an export by its declared type where a cast hides its function's own parameters", () => {
    const getModel = (read: string) =>
      `import { first } from "./first.ts";\nexport const pick: (items: readonly (0 | 1)[], index: 0 | 1) => number | undefined = ((...args: Array<any>) =>\n  args[0][args[1] + first]${read}) as any;\n`;
    const getThrown = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { pick } from "./pick.ts";
          const lists = [[]];
          for (let length = 1; length <= 3; length += 1) lists.push(...lists.filter((list) => list.length === length - 1).flatMap((list) => [[...list, 0], [...list, 1]]));
          const thrown = lists.flatMap((list) => [0, 1].flatMap((index) => { try { pick(list, index); return []; } catch (error) { return [error.constructor.name + ": " + error.message]; } }));
          console.log(JSON.stringify([...new Set(thrown)]));`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim();
    const writeModel = (read: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "first.ts"), "export const first = 0;\n");
      writeFileSync(join(directory, "pick.ts"), getModel(read));
      return directory;
    };

    it("agrees with Node", () => {
      const directory = writeModel("");
      expect(getThrown(directory)).toBe("[]");
      const result = runCli(directory, ["pick.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModel(".valueOf()");
      const fault = "TypeError: Cannot read properties of undefined (reading 'valueOf')";
      expect(getThrown(directory)).toBe(JSON.stringify([fault]));
      const result = runCli(directory, ["pick.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("constructs a value with the exports of a module that the checked file reaches only through another", () => {
    const writeModules = (read: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "counter.ts"),
        "export interface Counter {\n  readonly count: number;\n  next(): Counter;\n}\nexport const makeCounter = (count: 0 | 1): Counter => ({ count, next: () => makeCounter(1) });\n",
      );
      writeFileSync(
        join(directory, "label.ts"),
        'import { makeCounter } from "./counter.ts";\nexport const label = makeCounter(0).count === 0 ? "n" : "m";\n',
      );
      writeFileSync(
        join(directory, "read.ts"),
        `import type { Counter } from "./counter.ts";\nimport { label } from "./label.ts";\nexport const read = (counter: Counter) => \`\${label}\${${read}.next().count}\`;\n`,
      );
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { makeCounter } from "./counter.ts";
          import { read } from "./read.ts";
          for (const count of [0, 1]) { try { console.log(read(makeCounter(count))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("counter");
      expect(runInNode(directory)).toBe("n1\nn1\n");
      const result = runCli(directory, ["read.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls read with Counter := import("./counter.ts").makeCounter(count)',
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules("(counter.count === 1 ? undefined : counter)!");
      const fault = "TypeError: Cannot read properties of undefined (reading 'next')";
      expect(runInNode(directory)).toBe(`n1\n${fault}\n`);
      const result = runCli(directory, ["read.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("constructs a value with the class of a module that the checked file imports only for a type", () => {
    const writeModules = (grow: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "limit.ts"),
        "export class Limit {\n  count = 0;\n  most: 1 | 2;\n  constructor(most: 1 | 2) {\n    this.most = most;\n  }\n  inc() {\n    this.count++;\n    return this.count <= this.most;\n  }\n}\n",
      );
      writeFileSync(
        join(directory, "manager.ts"),
        'import { Limit } from "./limit.ts";\nexport class Manager {\n  limit: Limit;\n  constructor(limit: Limit) {\n    this.limit = limit;\n  }\n  grow() {\n    return this.limit.inc();\n  }\n}\n',
      );
      writeFileSync(
        join(directory, "grow.ts"),
        `import { Manager } from "./manager.ts";\nexport const grow = (manager: Manager) => ${grow};\n`,
      );
      writeFileSync(
        join(directory, "tsconfig.json"),
        '{ "compilerOptions": { "module": "nodenext", "allowImportingTsExtensions": true, "noEmit": true } }\n',
      );
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { Limit } from "./limit.ts";
          import { Manager } from "./manager.ts";
          import { grow } from "./grow.ts";
          for (const most of [1, 2]) { try { console.log(grow(new Manager(new Limit(most)))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("manager.grow()");
      expect(runInNode(directory)).toBe("true\ntrue\n");
      const result = runCli(directory, ["grow.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls grow with Limit := new import("./limit.ts").Limit(most); Manager := new import("./manager.ts").Manager(limit)',
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules(
        "(manager.grow() && manager.grow() ? manager : undefined)!.limit.count",
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'limit')";
      expect(runInNode(directory)).toBe(`${fault}\n2\n`);
      const result = runCli(directory, ["grow.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  it("shows the arguments of the call that throws", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "pick.ts"),
      'const limits: Record<string, number | undefined> = { a: 3 };\nexport const pick = (name: "a" | "b", count: 1 | 2) =>\n  count === 2 ? (limits[name] as number).toFixed(count) : name;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { pick } from "./pick.ts";\nfor (const name of ["a", "b"] as const) for (const count of [1, 2] as const) {\n  try {\n    pick(name, count);\n  } catch (error) {\n    console.log(name, count, String(error));\n  }\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
    expect(runNode(directory, "run.ts").stdout).toBe(`b 2 ${fault}\n`);
    const result = runCli(directory, ["pick.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"pick throws: ${fault}"\n[function |-> "pick", arguments |-> <<"b", 2>>, at |-> "pick.ts:2"]\n`,
    );
  });

  it("stops where every value that a constructor builds throws, as no call of the export can run", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "limit.ts"),
      'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Limit } from "./limit.ts";\nexport const use = (limit: Limit) => limit.most.toFixed(-1);\n',
    );
    const result = runCli(directory, ["use.ts"]);
    expect(result.stdout).toContain("tla-ts calls use with Limit := new Limit(most)");
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`,
    );
    expect(result.stdout).toContain(
      "tla-ts can't check any export of use.ts: it calls no function that it exports, for the reasons above\n",
    );
  });

  it("skips only the export whose parameter takes no value, and checks the others", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "limit.ts"),
      'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Limit } from "./limit.ts";\nexport const use = (limit: Limit) => limit.most.toFixed(-1);\nexport const pick = (count: 1 | 2) => [count][count].toFixed();\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { pick } from "./use.ts";\ntry {\n  pick(1);\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["use.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`,
    );
    expect(result.stdout).toContain(`"pick throws: ${fault}"\n`);
    expect(result.stdout).not.toContain("use throws");
  });

  it("counts a skipped export out of the functions that a passing check calls", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "limit.ts"),
      'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Limit } from "./limit.ts";\nexport const use = (limit: Limit) => limit.most.toFixed(-1);\nexport const half = (count: 1 | 2) => count / 2;\n',
    );
    const result = runCli(directory, ["use.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`,
    );
    expect(result.stdout).toContain(
      "tla-ts checks 1 of the 2 functions that use.ts exports: the lines above say why it calls none of the others\n",
    );
  });

  it("takes no step of a skipped export, and checks the steps of the others", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "limit.ts"),
      'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Limit } from "./limit.ts";\nclass Counter {\n  count = 0;\n  calls = 0;\n  bump(by: number) {\n    this.count = (this.count + by) % 7;\n    this.calls = Math.min(this.calls + 1, 2);\n    const items: number[][] = [[1]];\n    return this.calls === 2 && this.count === 4 ? items[1][0] : this.count;\n  }\n}\nconst total = new Counter();\nexport const use = (limit: Limit) => total.bump(limit.most);\nexport const add = (by: 1 | 2) => total.bump(by);\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { add } from "./use.ts";\nadd(2);\ntry {\n  add(2);\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading '0')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["use.ts"]);
    expect(result.stdout).not.toContain("tla-ts can't build a value with new Limit");
    expect(result.status).toBe(14);
    expect(result.stdout).toContain(
      `"tla-ts calls no use: its parameter limit takes no value, as every call of new Limit throws: most is below 3"\n`,
    );
    expect(result.stdout).toContain(`the second argument was:\n"${fault}"\n`);
    expect(result.stdout).toContain("State 2: <add(2) line ");
  });

  describe("names the action that throws, its arguments and its line", () => {
    const source =
      'let users: { name: string }[] = [{ name: "a" }];\nexport const remove = () => {\n  if (users.length > 0) users.pop();\n};\nexport const rename = (to: "b" | "c") => {\n  users[0].name = to;\n};\nexport const relabel = (to: "b" | "c") => {\n  if (users.length > 0) users[0].name = to;\n};\n';
    const fault = "TypeError: Cannot set properties of undefined (setting 'name')";
    it.each([
      ["", fault, 14],
      ["-strictThrows", "Cannot set properties of undefined (setting 'name')", 14],
    ])("as the stateless check does %s", (flag, shown, status) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "fault.ts"), source);
      writeFileSync(
        join(directory, "run.ts"),
        'import { remove, rename } from "./fault.ts";\nremove();\ntry {\n  rename("b");\n} catch (error) {\n  console.log(String(error));\n}\n',
      );
      expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
      const result = runCli(directory, [...(flag === "" ? [] : [flag]), "fault.ts"]);
      expect(result.status).toBe(status);
      expect(result.stdout).toContain(
        `the second argument was:\n"rename throws: ${shown} (arguments <<\\"c\\">>, at fault.ts:5)"\n`,
      );
    });
  });

  describe("stops rather than skips an export whose parameter takes other values than the constructor's", () => {
    it.each([
      ["an empty array", "(limits: readonly Limit[]) => limits.length"],
      ["undefined", "(box: { readonly limit: Limit } | undefined) => box === undefined"],
    ])("such as %s", (_name, use) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "limit.ts"),
        'export class Limit {\n  most: number;\n  constructor(most: 1 | 2) {\n    if (most < 3) throw new RangeError("most is below 3");\n    this.most = most;\n  }\n}\n',
      );
      writeFileSync(
        join(directory, "use.ts"),
        `import { Limit } from "./limit.ts";\nexport const use = ${use};\nexport const half = (count: 1 | 2) => count / 2;\n`,
      );
      const result = runCli(directory, ["use.ts"]);
      expect(result.status).toBe(75);
      expect(result.stdout).toContain(
        "tla-ts can't build a value with new Limit, as every call of it throws: most is below 3",
      );
      expect(result.stdout).not.toContain("tla-ts calls no use");
    });
  });

  it("notes rather than skips an export whose constructor takes values it can't list", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "tree.ts"),
      'export class Tree {\n  kids: Tree[];\n  constructor(kids: Tree[]) {\n    if (kids.length < 3) throw new RangeError("too few kids");\n    this.kids = kids;\n  }\n}\nexport const count = (tree: Tree) => tree.kids.length;\n',
    );
    const result = runCli(directory, ["tree.ts"]);
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      "tla-ts calls no count: its parameter tree is an instance of a class, whose values tla-ts can't list\n",
    );
    expect(result.stdout).not.toContain("takes no value");
  });

  it("calls an export with its union's other values where every value that a factory builds throws", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "box.ts"),
      'export interface Box {\n  readonly value: number;\n  read(): number;\n}\nexport const parse = (text: string): Box => {\n  if (!/^[0-9]+$/.test(text)) throw new SyntaxError("text holds no digits");\n  const value = Number(text);\n  return { value, read: () => value };\n};\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { type Box } from "./box.ts";\nexport const use = (box: Box | undefined) => box!.value;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { use } from "./use.ts";\ntry {\n  use(undefined);\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'value')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["use.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"use throws: ${fault}"\n[function |-> "use", arguments |-> <<Undefined>>, at |-> "use.ts:2"]\n`,
    );
  });

  it("agrees with Node where a generic factory builds a subtype of a type parameter's constraint", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "shape.ts"),
      'export interface Shape<out T, out R = never> {\n  readonly "Type": T;\n  readonly "Services": R;\n}\nexport interface Literal<L extends string> extends Shape<L> {\n  readonly literal: L;\n}\nexport const Literal = <L extends string>(literal: L) => ({ literal }) as Literal<L>;\nexport const shout = <S extends Shape<unknown>>(shape: S) =>\n  ("literal" in shape && shape.literal === "b" ? undefined : shape)!.toString();\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { Literal, shout } from "./shape.ts";\nfor (const literal of ["", "a", "b"]) {\n  try {\n    shout(Literal(literal));\n  } catch (error) {\n    console.log(literal, String(error));\n  }\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toString')";
    expect(runNode(directory, "run.ts").stdout).toBe(`b ${fault}\n`);
    const result = runCli(directory, ["shape.ts"]);
    expect(result.stdout).toContain("tla-ts calls shout with ");
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"shout throws: ${fault}"`);
  });

  it("builds a type's values with a later module's factories of that type before a subtype's generic factory", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "task.ts"),
      "export interface Task {\n  run(): number;\n}\nexport const succeed = (value: 1 | 2): Task => ({ run: () => value });\n",
    );
    writeFileSync(
      join(directory, "reference.ts"),
      'import type { Task } from "./task.ts";\nexport interface Reference<S> extends Task {\n  readonly key: S;\n}\nexport const Reference = <S extends string>(key: S): Reference<S> => ({ key, run: () => 0 });\n',
    );
    writeFileSync(
      join(directory, "use.ts"),
      'import { Reference } from "./reference.ts";\nimport { succeed, type Task } from "./task.ts";\nexport const keyed = Reference("a");\nexport const made = succeed(1);\nexport const use = (task: Task) => (task.run() === 2 ? undefined : task)!.run();\n',
    );
    const result = runCli(directory, ["use.ts"]);
    expect(result.stdout).toContain("tla-ts calls use with Task := succeed(value)\n");
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"use throws: TypeError: Cannot read properties of undefined (reading 'run')"`,
    );
  });

  it("builds a value with a factory whose type argument is a member of a type parameter's constraint", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "graph.ts"),
      'export type Kind = "directed" | "undirected";\nexport interface Graph<out N, T extends Kind = "directed"> extends Iterable<N> {\n  readonly type: T;\n  readonly edges: ReadonlyArray<N>;\n}\nexport const directed = <N>(): Graph<N, "directed"> => ({\n  type: "directed",\n  edges: [],\n  *[Symbol.iterator]() {},\n});\nexport const size = <N, T extends Kind>(graph: Graph<N, T>) =>\n  (graph.edges.length === 0 ? undefined : graph)!.edges.length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { directed, size } from "./graph.ts";\ntry {\n  size(directed());\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'edges')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["graph.ts"]);
    expect(result.stdout).toContain("tla-ts calls size with Graph<N, T> := directed()\n");
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"size throws: ${fault}"`);
  });

  it("builds a value with a factory whose type parameter's constraint holds the wanted type argument", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "graph.ts"),
      'export type Kind = "directed" | "undirected";\nexport interface Graph<T extends Kind> extends Iterable<number> {\n  readonly type: T;\n  readonly edges: ReadonlyArray<number>;\n}\nexport interface MutableGraph<in out T extends Kind> extends Iterable<number> {\n  readonly type: T;\n  readonly edges: Array<number>;\n}\nexport const directed = (): Graph<"directed"> => ({\n  type: "directed",\n  edges: [],\n  *[Symbol.iterator]() {},\n});\nexport const beginMutation = <T extends Kind>(graph: Graph<T>): MutableGraph<T> => ({\n  type: graph.type,\n  edges: [...graph.edges],\n  *[Symbol.iterator]() {},\n});\nexport const size = <T extends Kind>(mutable: MutableGraph<T>) =>\n  (mutable.edges.length === 0 ? undefined : mutable)!.edges.length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { beginMutation, directed, size } from "./graph.ts";\ntry {\n  size(beginMutation(directed()));\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'edges')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["graph.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls size with Graph<T> := directed(); MutableGraph<T> := beginMutation(graph)\n",
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"size throws: ${fault}"`);
  });

  it("builds a value with a factory that returns it through a type alias", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "graph.ts"),
      'export interface Graph<out N, T extends "directed" | "undirected"> extends Iterable<N> {\n  readonly type: T;\n  readonly edges: ReadonlyArray<N>;\n}\nexport type DirectedGraph<N> = Graph<N, "directed">;\nexport const directed = <N>(): DirectedGraph<N> => ({\n  type: "directed",\n  edges: [],\n  *[Symbol.iterator]() {},\n});\nexport const size = (graph: Graph<number, "directed">) =>\n  (graph.edges.length === 0 ? undefined : graph)!.edges.length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { directed, size } from "./graph.ts";\ntry {\n  size(directed());\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'edges')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["graph.ts"]);
    expect(result.stdout).toContain(
      'tla-ts calls size with Graph<number, "directed"> := directed()\n',
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"size throws: ${fault}"`);
  });

  it("lists a NoInfer type argument's values as the type argument's own", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "box.ts"),
      "export interface Box<T> {\n  readonly value: T;\n  read(): T;\n}\nexport const make = <T extends 1 | 2>(value: T): Box<T> => ({ value, read: () => value });\nexport const combine = <T extends 1 | 2>(left: Box<T>, right: Box<NoInfer<T>>) =>\n  (left.read() === right.read() ? undefined : left)!.value + right.value;\n",
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { combine, make } from "./box.ts";\ntry {\n  combine(make(1), make(1));\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'value')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["box.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls combine with T := ({1, 2}); Box<T> := make(value); Box<NoInfer<T>> := make(value)\n",
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"combine throws: ${fault}"`);
  });

  it("builds a NoInfer type argument's value with a factory of the type argument's values", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "graph.ts"),
      'export interface Graph<T extends "directed" | "undirected"> extends Iterable<number> {\n  readonly type: T;\n  readonly edges: ReadonlyArray<number>;\n}\nexport const directed = (): Graph<"directed"> => ({\n  type: "directed",\n  edges: [],\n  *[Symbol.iterator]() {},\n});\nexport const compose = <T extends "directed" | "undirected">(self: Graph<T>, that: Graph<NoInfer<T>>) =>\n  (that.edges.length === 0 ? undefined : self)!.edges.length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { compose, directed } from "./graph.ts";\ntry {\n  compose(directed(), directed());\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'edges')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["graph.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls compose with Graph<T> := directed(); Graph<NoInfer<T>> := directed()\n",
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"compose throws: ${fault}"`);
  });

  it("lists a string-keyed record as the records over the strings it samples", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "keys.ts"),
      "export const firstKey = (self: Record<string, number>): string =>\n  Object.keys(self)[0].toUpperCase();\n",
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { firstKey } from "./keys.ts";\ntry {\n  firstKey({});\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toUpperCase')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["keys.ts"]);
    expect(result.stdout).toContain('tla-ts calls firstKey with string keys as {"", "a", "b"}\n');
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"firstKey throws: ${fault}"`);
  });

  it("lists a string-keyed record in a union with a number", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "keys.ts"),
      'export const size = (input: number | Record<string, 1>): number =>\n  typeof input === "number" ? input : Object.keys(input)[0].length;\n',
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { size } from "./keys.ts";\ntry {\n  size({});\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'length')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["keys.ts"]);
    expect(result.stdout).toContain('tla-ts calls size with string keys as {"", "a", "b"}\n');
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"size throws: ${fault}"`);
  });

  it("skips a union of an iterable and a string-keyed record, whose values TLC can't compare", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "keys.ts"),
      "export const count = (input: Iterable<1 | 2> | Record<string, 1 | 2>): number =>\n  Symbol.iterator in input ? [...input].length : Object.keys(input).length;\nexport const one = (value: 1 | 2): number => value;\n",
    );
    const result = runCli(directory, ["keys.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls no count: its parameter input takes values it can't list: Iterable<1 | 2> | Record<string, 1 | 2> mixes values that TLC can't compare, such as a string and a number\n",
    );
    expect(result.stdout).toContain("tla-ts checks 1 of the 2 functions that keys.ts exports");
    expect(result.status).toBe(0);
  });

  it("lists a mapped type over a string type parameter as a string-keyed record", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "keyed.ts"),
      "export type Keyed<K extends string, A> = { readonly [P in K]: A };\nexport const read = <K extends string>(self: Keyed<K, number>, key: K): string =>\n  self[key].toFixed();\n",
    );
    writeFileSync(
      join(directory, "run.ts"),
      'import { read } from "./keyed.ts";\ntry {\n  read({}, "a");\n} catch (error) {\n  console.log(String(error));\n}\n',
    );
    const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
    expect(runNode(directory, "run.ts").stdout).toBe(`${fault}\n`);
    const result = runCli(directory, ["keyed.ts"]);
    expect(result.stdout).toContain(
      'tla-ts calls read with K := {"", "a", "b"}; string keys as {"", "a", "b"}\n',
    );
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(`"read throws: ${fault}"`);
  });

  describe("builds a value with a module's other factories where one of them always throws", () => {
    const writeModules = (most: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "box.ts"),
        'export interface Box {\n  readonly value: number;\n  read(): number;\n}\nexport const make = (value: 1 | 2): Box => ({ value, read: () => value });\nexport const broken = (): Box => {\n  throw new TypeError("broken never builds a box");\n};\n',
      );
      writeFileSync(
        join(directory, "use.ts"),
        `import { type Box } from "./box.ts";\nexport const use = (box: Box) => (box.read() > ${most} ? undefined : box)!.value;\n`,
      );
      writeFileSync(
        join(directory, "calls.ts"),
        'import { broken, make } from "./box.ts";\nimport { use } from "./use.ts";\nuse(make(1));\nuse(make(2));\ntry {\n  broken();\n} catch (error) {\n  if (!(error instanceof TypeError)) throw error;\n}\n',
      );
      return directory;
    };

    it("checks the calls that make builds", () => {
      const directory = writeModules(2);
      expect(runNode(directory, "calls.ts").status).toBe(0);
      const result = runCli(directory, ["use.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls use with Box := import("./box.ts").make(value), import("./box.ts").broken()',
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("stops where Node stops on a box that make builds", () => {
      const directory = writeModules(1);
      const fault = "TypeError: Cannot read properties of undefined (reading 'value')";
      expect(runNode(directory, "calls.ts").stderr).toContain(fault);
      const result = runCli(directory, ["use.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`"use throws: ${fault}"`);
    });
  });

  describe("constructs a value with the class of a module that a type-only import names", () => {
    const writeModules = (grow: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
      writeFileSync(
        join(directory, "limit.ts"),
        "export class Limit {\n  count = 0;\n  most: 1 | 2;\n  constructor(most: 1 | 2) {\n    this.most = most;\n  }\n  inc() {\n    this.count++;\n    return this.count <= this.most;\n  }\n}\n",
      );
      writeFileSync(
        join(directory, "manager.ts"),
        'import type { Limit } from "./limit.ts";\nexport class Manager {\n  limit: Limit;\n  constructor(limit: Limit) {\n    this.limit = limit;\n  }\n  grow() {\n    return this.limit.inc();\n  }\n}\n',
      );
      writeFileSync(
        join(directory, "grow.ts"),
        `import type { Manager } from "./manager.ts";\nexport const grow = (manager: Manager) => ${grow};\n`,
      );
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { Limit } from "./limit.ts";
          import { Manager } from "./manager.ts";
          import { grow } from "./grow.ts";
          for (const most of [1, 2]) { try { console.log(grow(new Manager(new Limit(most)))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("manager.grow()");
      expect(runInNode(directory)).toBe("true\ntrue\n");
      const result = runCli(directory, ["grow.ts"]);
      expect(result.stdout).toContain(
        'tla-ts calls grow with Limit := new import("./limit.ts").Limit(most); Manager := new import("./manager.ts").Manager(limit)',
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules(
        "(manager.grow() && manager.grow() ? manager : undefined)!.limit.count",
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'limit')";
      expect(runInNode(directory)).toBe(`${fault}\n2\n`);
      const result = runCli(directory, ["grow.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  it("builds no value with a module that a type-only import names and that loads the checked file", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
    writeFileSync(
      join(directory, "manager.ts"),
      'import { STEP } from "./grow.ts";\nconst step = STEP;\nexport class Manager {\n  count = 0;\n  grow() {\n    this.count += step;\n    return this.count;\n  }\n}\n',
    );
    writeFileSync(
      join(directory, "grow.ts"),
      'import type { Manager } from "./manager.ts";\nexport const STEP = 1;\nexport const grow = (manager: Manager) => manager.grow();\n',
    );
    expect(
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import { Manager } from "./manager.ts";\nimport { grow } from "./grow.ts";\nconsole.log(grow(new Manager()));',
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout,
    ).toBe("1\n");
    const result = runCli(directory, ["grow.ts"]);
    expect(result.stdout).toContain(
      "tla-ts calls no grow: its parameter manager is an instance of a class, whose values tla-ts can't list",
    );
    expect(result.stdout).not.toContain("before initialization");
  });

  describe("constructs a value with a call that leaves out an optional parameter whose values tla-ts can't list", () => {
    const writeModules = (read: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "box.ts"),
        "export interface Box {\n  readonly size: number;\n  read(): number;\n}\nexport const makeBox = (size: 0 | 1, made?: RegExp): Box => ({ size, read: () => (made === undefined ? size : 0) });\n",
      );
      writeFileSync(
        join(directory, "measure.ts"),
        `import { makeBox, type Box } from "./box.ts";\nexport const empty = makeBox(0);\nexport const measure = (box: Box) => ${read}[box.read()].toFixed();\n`,
      );
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { makeBox } from "./box.ts";
          import { measure } from "./measure.ts";
          for (const size of [0, 1]) { try { console.log(measure(makeBox(size))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("[10, 20]");
      expect(runInNode(directory)).toBe("10\n20\n");
      const result = runCli(directory, ["measure.ts"]);
      expect(result.stdout).toContain("tla-ts calls measure with Box := makeBox(size)");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules("[10]");
      const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
      expect(runInNode(directory)).toBe(`10\n${fault}\n`);
      const result = runCli(directory, ["measure.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("constructs an object with the constructors of a type that extends its type", () => {
    const writeModules = (read: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "scope.ts"),
        "export interface Scope {\n  readonly size: number;\n  add(): void;\n}\nexport interface Closeable extends Scope {\n  close(): void;\n}\nexport const makeCloseable = (size: 0 | 1): Closeable => ({ size, add: () => {}, close: () => {} });\n",
      );
      writeFileSync(
        join(directory, "read.ts"),
        `import { makeCloseable, type Scope } from "./scope.ts";\nexport const opened = makeCloseable(0).size;\nexport const read = (scope: Scope) => ${read}[scope.size].toFixed();\n`,
      );
      return directory;
    };
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { makeCloseable } from "./scope.ts";
          import { read } from "./read.ts";
          for (const size of [0, 1]) { try { console.log(read(makeCloseable(size))); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = writeModules("[1, 2]");
      expect(runInNode(directory)).toBe("1\n2\n");
      const result = runCli(directory, ["read.ts"]);
      expect(result.stdout).toContain("tla-ts calls read with Scope := makeCloseable(size)");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = writeModules("[1]");
      const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
      expect(runInNode(directory)).toBe(`1\n${fault}\n`);
      const result = runCli(directory, ["read.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("calls a callback of an object as a function that returns one value", () => {
    const getModule = (values: string) =>
      `export interface Box {\n  readonly size: number;\n  read(): number;\n}\nexport const makeBox = (size: 0 | 1): Box => ({ size, read: () => size });\nexport const apply = (box: Box, f: (box: Box) => 0 | 1) => ${values}[f(box)].toFixed();\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { apply, makeBox } from "./box.ts";
          for (const value of [0, 1]) { try { console.log(apply(makeBox(0), () => value)); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), getModule("[1, 2]"));
      expect(runInNode(directory)).toBe("1\n2\n");
      const result = runCli(directory, ["box.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls apply with Box := makeBox(size); callbacks whose first argument no table keys as constants",
      );
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "box.ts"), getModule("[1]"));
      const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
      expect(runInNode(directory)).toBe(`1\n${fault}\n`);
      const result = runCli(directory, ["box.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("stops listing a type whose methods nest new instances of it without end", () => {
    const chain =
      "export interface Chain<A> {\n  readonly value: A;\n  then<B>(f: (chain: Chain<A>) => Chain<B>): Chain<B>;\n}\nexport const read = (chain: Chain<0 | 1>) => chain.value;\n";

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "chain.ts"), chain);
      expect(runNode(directory, "chain.ts").status).toBe(0);
      const result = runCli(directory, ["chain.ts"]);
      expect(result.stdout).toContain(
        "tla-ts calls no read: its parameter chain is an object with methods, whose values tla-ts can't list",
      );
      expect(result.status).toBe(75);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "chain.ts"),
        `${chain}export const first = (values: readonly (0 | 1)[]) => values[0].toFixed();\n`,
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'toFixed')";
      const thrown = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { first } from "./chain.ts";
          try { first([]); } catch (error) { console.log(error.constructor.name + ": " + error.message); }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;
      expect(thrown).toBe(`${fault}\n`);
      const result = runCli(directory, ["chain.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(`the second argument was:\n"${fault}"`);
    });
  });

  describe("checks no deadlock of a module, whose exports can always be called again", () => {
    const getModel = (read: string) =>
      `const cache = new Map<string, number>();\nexport const measure = (text: "a" | "b") => {\n  const cached = cache.get(text);\n  if (cached !== undefined) return cached${read};\n  cache.set(text, text.length);\n  return text.length;\n};\n`;
    const runInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { measure } from "./cache.ts";
          for (const text of ["a", "b", "a", "b"]) { try { console.log(measure(text)); } catch (error) { console.log(error.constructor.name + ": " + error.message); } }`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "cache.ts"), getModel(""));
      expect(runInNode(directory)).toBe("1\n1\n1\n1\n");
      const result = runCli(directory, ["cache.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("5 distinct states found");
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      const checked = runCli(directory, ["-checkDeadlock", "cache.ts"]);
      expect(checked.status).toBe(11);
      expect(checked.stdout).toContain("Error: Deadlock reached.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "cache.ts"),
        getModel(" + (undefined as unknown as { size: number }).size"),
      );
      const fault = "TypeError: Cannot read properties of undefined (reading 'size')";
      expect(runInNode(directory)).toBe(`1\n1\n${fault}\n${fault}\n`);
      const result = runCli(directory, ["cache.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain(
        `"measure throws: ${fault} (arguments <<\\"a\\">>, at cache.ts:2)"`,
      );
    });
  });

  describe("checks state variables whose names TLA+ can't spell, as $ and _", () => {
    const getModel = (check: string) =>
      `let b = 0;\nlet $ = 0;\nlet _ = 10;\nexport const bump = () => {\n  if ($ >= 2) return;\n  $ += 1;\n  _ -= 1;\n};\nexport const isKept = () => ${check};\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "names.ts"), getModel("$ + _ === 10 && b === 0"));
      expect(runNode(directory, "names.ts").status).toBe(0);
      const result = runCli(directory, ["-checkDeadlock", "names.ts"]);
      expect(result.status).toBe(11);
      expect(result.stdout).toContain("Error: Deadlock reached.");
      expect(result.stdout).toContain("/\\ $ = 2\n/\\ b = 0\n/\\ _ = 8");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "names.ts"), getModel("$ < 2"));
      const result = runCli(directory, ["names.ts"]);
      expect(result.status).toBe(12);
      expect(result.stdout).toContain("Invariant isKept is violated.");
      expect(result.stdout).toContain("/\\ $ = 2\n/\\ b = 0\n/\\ _ = 8");
    });
  });

  describe.each([
    ["main.cjs", "lib.cjs", 'const lib = require("./lib.cjs");\nconsole.log(lib);\n'],
    ["main.mjs", "lib.mjs", 'import { value } from "./lib.mjs";\nconsole.log(value);\n'],
  ])("exits with Node's code and stderr where %s loads a file that throws", (entry, lib, main) => {
    const getLib = (padding: string) =>
      lib.endsWith(".cjs")
        ? `const value = 1;\n${padding}if (value === 1) {\n  throw new RangeError("from lib");\n}\nmodule.exports = value;\n`
        : `export const value = 1;\n${padding}throw new TypeError("from module");\n`;
    const getRun = (padding: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, entry), main);
      writeFileSync(join(directory, lib), getLib(padding));
      return [getExit(runNode(directory, entry)), getExit(runCli(directory, [entry]))];
    };

    it("agrees with Node", () => {
      const [node, cli] = getRun("");
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun("\n\n");
      expect(cli).toEqual(node);
      expect(cli).not.toEqual(getRun("")[1]);
    });
  });

  describe.each([
    [
      "a name that isn't defined",
      "names.mjs",
      (padding: string) => `${padding}describe("x", () => {});\n`,
    ],
    [
      "a name that isn't defined in CommonJS",
      "names.cjs",
      (padding: string) => `${padding}describe("x", () => {});\n`,
    ],
    [
      "a read of a property of null",
      "reads.mjs",
      (padding: string) => `const read = (value) => ${padding}value.x;\nread(null);\n`,
    ],
    [
      "a call of a value that isn't a function",
      "calls.mjs",
      (padding: string) => `const value = 1;\n${padding}value();\n`,
    ],
    [
      "a name that starts its statement",
      "starts.mjs",
      (padding: string) => `const run = () => {\n${padding}  return  missing;\n};\nrun();\n`,
    ],
  ])("prints what Node prints for %s that the engine throws", (_kind, file, getSource) => {
    const getRun = (padding: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, file), getSource(padding));
      return [getExit(runNode(directory, file)), getExit(runCli(directory, [file]))];
    };

    it("agrees with Node", () => {
      const [node, cli] = getRun("");
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun("  ");
      expect(cli).toEqual(node);
      expect(cli).not.toEqual(getRun("")[1]);
    });
  });

  describe("reads the stack of an error that the engine throws", () => {
    const getRun = (column: number) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "stack.mjs"),
        `const read = () => missing;\ntry {\n  read();\n} catch (error) {\n  const expected = \`ReferenceError: missing is not defined\\n    at read (\${import.meta.url}:1:${column})\\n    at \${import.meta.url}:3:3\`;\n  if (error.stack.split("\\n").slice(0, 3).join("\\n") !== expected) throw new Error("wrong stack");\n}\n`,
      );
      return [getExit(runNode(directory, "stack.mjs")), getExit(runCli(directory, ["stack.mjs"]))];
    };

    it("agrees with Node", () => {
      const [node, cli] = getRun(20);
      expect(node[0]).toBe(0);
      expect(cli).toEqual(node);
    });

    it("rejects another result", () => {
      const [node, cli] = getRun(21);
      expect(node[0]).toBe(1);
      expect(cli).toEqual(node);
    });
  });

  it("collects coverage of a program's own operators within a small heap, as JS.tla's stay unexpanded", () => {
    const directory = copyFixtures("passing");
    cpSync(
      join(import.meta.dirname, "../fixtures/typescript/examples/hour-clock/hour-clock.ts"),
      join(directory, "hour-clock.ts"),
    );
    const result = spawnSync(
      process.execPath,
      ["--max-old-space-size=300", DIST_CLI, "-coverage", "1", "hour-clock.ts"],
      { cwd: directory, encoding: "utf8" },
    );
    expect(getExit(result)).toEqual([0, ""]);
    const statistics = result.stdout.slice(
      result.stdout.indexOf("\n<"),
      result.stdout.indexOf("End of statistics."),
    );
    expect(statistics.replaceAll(/line \d+/g, "line N")).toBe(
      [
        "",
        "<model line N, col 10 to line N, col 14 of module ProgramCode>: 0",
        "<Init line N, col 1 to line N, col 4 of module ProgramCode>: 12:12",
        "  line N, col 9 to line N, col 28 of module ProgramCode: 12",
        "  |line N, col 19 to line N, col 28 of module ProgramCode: 1",
        "<tick line N, col 1 to line N, col 4 of module ProgramCode>: 0:12",
        "  line N, col 9 to line N, col 50 of module ProgramCode: 12",
        "<isHour line N, col 1 to line N, col 6 of module ProgramCode>",
        "  line N, col 11 to line N, col 42 of module ProgramCode: 12",
        "",
      ].join("\n"),
    );
  });

  describe("stops a check that runs out of the heap that Node gives it", () => {
    const getScript = (count: number) =>
      `const values = [${Array.from({ length: count }, (_value, index) => `${index}.5`).join(", ")}];\nif (values.length !== ${count}) throw new RangeError("length " + values.length);\n`;
    const runLimited = (directory: string, file: string) =>
      spawnSync(process.execPath, ["--max-old-space-size=300", DIST_CLI, file], {
        cwd: directory,
        encoding: "utf8",
      });

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(10));
      expect(runNode(directory, "values.mjs").status).toBe(0);
      expect(getExit(runLimited(directory, "values.mjs"))).toEqual([0, ""]);
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "values.mjs"), getScript(24_000));
      expect(runNode(directory, "values.mjs").status).toBe(0);
      const result = runLimited(directory, "values.mjs");
      expect(result.status).toBe(255);
      expect(result.stderr).toMatch(
        /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n$/,
      );
    });

    it("keeps the files a shared group checked before it ran out of the heap", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "small.mjs"), getScript(10));
      writeFileSync(join(directory, "large.mjs"), getScript(24_000));
      writeFileSync(join(directory, "late.mjs"), getScript(10));
      const result = spawnSync(
        process.execPath,
        ["--max-old-space-size=300", DIST_CLI, "-shared", "small.mjs", "large.mjs", "late.mjs"],
        { cwd: directory, encoding: "utf8" },
      );
      expect(result.status).toBe(255);
      expect(result.stdout.match(/^(Checking|tla-ts checks) .*$/gm)).toEqual([
        "Checking small.mjs",
        "tla-ts checks large.mjs alone [heap-split]: its group ran out of Node's heap",
        "Checking large.mjs",
        "Checking late.mjs",
      ]);
      expect(result.stderr).toMatch(
        /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n$/,
      );
    });
  });

  describe("keeps checking a shared run's files after a check aborts Node on the heap", () => {
    const GROWS_SET =
      'import { isMainThread } from "node:worker_threads";\nimport fs from "node:fs";\nconst read = fs.readFileSync;\nif (!isMainThread) {\n  fs.readFileSync = (path, ...rest) => {\n    if (String(path).endsWith("grows.mjs")) {\n      const grown = new Set();\n      for (let index = 0; ; index += 1) grown.add({ index });\n    }\n    return read(path, ...rest);\n  };\n}\n';
    const runShared = (late: string) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "grows-set.mjs"), GROWS_SET);
      writeFileSync(join(directory, "small.mjs"), 'console.log("small");\n');
      writeFileSync(join(directory, "grows.mjs"), 'console.log("grows");\n');
      writeFileSync(join(directory, "late.mjs"), late);
      return {
        node: runNode(directory, "late.mjs"),
        result: spawnSync(
          process.execPath,
          [
            "--max-old-space-size=200",
            "--import=./grows-set.mjs",
            DIST_CLI,
            "-shared",
            "small.mjs",
            "grows.mjs",
            "late.mjs",
          ],
          { cwd: directory, encoding: "utf8" },
        ),
      };
    };

    it("agrees with Node", () => {
      const run = runShared('console.log("late");\n');
      expect(run.node.status).toBe(0);
      expect(run.result.status).toBe(255);
      expect(
        run.result.stdout.match(/^(Checking |tla-ts checks |Model checking completed).*$/gm),
      ).toEqual([
        "Checking small.mjs",
        "Model checking completed. No error has been found.",
        "tla-ts checks grows.mjs alone [heap-split]: its group ran out of Node's heap",
        "Checking grows.mjs",
        "Checking late.mjs",
        "Model checking completed. No error has been found.",
      ]);
      expect(run.result.stderr).toMatch(
        /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n$/,
      );
    });

    it("rejects another result", () => {
      const run = runShared('throw new RangeError("late");\n');
      expect(run.node.status).toBe(1);
      expect(run.result.status).toBe(255);
      expect(run.result.stdout).toContain("Checking late.mjs");
      expect(run.result.stderr).toMatch(
        /^TlaHeapLimitError: tla-ts can't check this program within Node's default heap of \d+ MB\n[^]*RangeError: late/,
      );
    });
  });

  describe("stops only the export whose check runs out of the heap that Node gives it", () => {
    const getModule = (isExported: boolean) =>
      `${isExported ? "export " : ""}const diverge = (isLooped: boolean): number => {\n  const out: unknown[] = [];\n  while (isLooped) out.push(out.slice());\n  return out.length;\n};\n\nexport const thrower = (isThrown: boolean): number => {\n  if (isThrown) throw new RangeError("thrown");\n  return 1;\n};\n`;
    const runLimited = (directory: string, isExported: boolean) => {
      writeFileSync(join(directory, "held.ts"), getModule(isExported));
      return spawnSync(
        process.execPath,
        [
          "--max-old-space-size=150",
          DIST_CLI,
          "-strictThrows",
          "-seed",
          "1",
          "-fp",
          "1",
          "held.ts",
        ],
        { cwd: directory, encoding: "utf8" },
      );
    };
    const getChecked = (stdout: string) =>
      stdout
        .split("\n")
        .filter((line) => !line.startsWith("tla-ts "))
        .join("\n")
        .replace(/\[pid: \d+\]/g, "")
        .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "")
        .replace(/Finished in \S+/g, "");

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "held.ts"), getModule(true));
      writeFileSync(
        join(directory, "diverge.mts"),
        'import { diverge } from "./held.ts";\ndiverge(true);\n',
      );
      writeFileSync(
        join(directory, "thrower.mts"),
        'import { thrower } from "./held.ts";\nthrower(true);\n',
      );
      const diverged = spawnSync(process.execPath, ["--max-old-space-size=20", "diverge.mts"], {
        cwd: directory,
        encoding: "utf8",
      });
      expect(diverged.stderr).toContain("JavaScript heap out of memory");
      expect(runNode(directory, "thrower.mts").stderr).toContain("RangeError: thrown");
    });

    it("says it can't check the export, then checks the others", () => {
      const result = runLimited(copyFixtures("passing"), true);
      expect(result.stderr).toBe("");
      expect(result.stdout).toMatch(
        /^tla-ts calls no diverge: its check ran out of Node's default heap of \d+ MB\n/,
      );
      expect(result.stdout).toContain("thrower throws: thrown");
      expect(result.status).toBe(10);
    });

    it("prints what a check of the file without the export prints", () => {
      const directory = copyFixtures("passing");
      const held = runLimited(directory, true);
      const unexported = runLimited(directory, false);
      expect(held.status).toBe(unexported.status);
      expect(getChecked(held.stdout)).toBe(getChecked(unexported.stdout));
    });

    it("checks such a file of a shared run as a run of it alone does", () => {
      const directory = copyFixtures("passing");
      const alone = runLimited(directory, true);
      writeFileSync(
        join(directory, "small.ts"),
        "export const isOne = (value: 0 | 1) => value === 1;\n",
      );
      const shared = spawnSync(
        process.execPath,
        [
          "--max-old-space-size=150",
          DIST_CLI,
          "-strictThrows",
          "-seed",
          "1",
          "-fp",
          "1",
          "-shared",
          "small.ts",
          "held.ts",
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const getMasked = (stdout: string) =>
        stdout
          .replace(/\[pid: \d+\]/g, "")
          .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "")
          .replace(/Finished in \S+/g, "");
      expect(shared.status).toBe(alone.status);
      expect(shared.stderr).toBe(alone.stderr);
      expect(getMasked(shared.stdout.split("Checking held.ts\n").at(-1) ?? "")).toBe(
        getMasked(alone.stdout),
      );
    });
  });

  describe("prints the output it holds while it checks the exports when it's interrupted", () => {
    it("prints the header of a check that a signal stops in an export's check", async () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "loop.ts"),
        'export const first = (isThrown: boolean): number => {\n  if (isThrown) throw new RangeError("first");\n  return 1;\n};\n\nexport const loop = (isLooped: boolean): number => {\n  let count = 0;\n  while (isLooped) count += 1;\n  return count;\n};\n',
      );
      const printed = join(directory, "printed.txt");
      const checking = spawn(process.execPath, [DIST_CLI, "-userFile", printed, "loop.ts"], {
        cwd: directory,
      });
      let stdout = "";
      checking.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
      });
      const exited = new Promise((resolve) => {
        checking.on("exit", (_code, signal) => resolve(signal));
      });
      while (!existsSync(printed) || !readFileSync(printed, "utf8").includes("first throws")) {
        // HACK: the CLI holds its output while loop's check runs, so the test polls the user file PrintT writes.
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      checking.kill("SIGINT");
      expect(await exited).toBe("SIGINT");
      expect(stdout).toMatch(
        /^TLC2 Version .*\n.*\nParsing file .*loop\.ts\nStarting\.\.\. \(.*\)\n$/,
      );
    });
  });

  describe("streams the output of a check that calls no export", () => {
    it("prints the TLC banner while the model's start still runs", async () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "spin.ts"),
        "const getLimit = () => {\n  let limit = 0;\n  while (limit >= 0) limit += 1;\n  return limit;\n};\nconst limit = getLimit();\nlet count = 0;\n\nexport const step = () => {\n  if (count < limit) count += 1;\n};\n",
      );
      const checking = spawn(process.execPath, [DIST_CLI, "spin.ts"], { cwd: directory });
      const exited = new Promise((resolve) => {
        checking.on("exit", (_code, signal) => resolve(signal));
      });
      const stdout = await new Promise<string>((resolve) => {
        checking.stdout.setEncoding("utf8").once("data", resolve);
      });
      checking.kill("SIGKILL");
      expect(await exited).toBe("SIGKILL");
      expect(stdout).toMatch(/^TLC2 Version /);
    });
  });

  describe("rejects the time zones a model's strings name as Node's Intl does", () => {
    const getModel = (rejected: string) =>
      `export const isZone = (name: string) => {\n  if (name === "") return false;\n  try {\n    new Intl.DateTimeFormat("en-US", { timeZone: name });\n    return true;\n  } catch (error) {\n    ${rejected};\n  }\n};\n`;
    const isRejected = (name: string) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: name });
        return false;
      } catch {
        return true;
      }
    };

    it("agrees with Node", () => {
      expect(["a", "b"].every(isRejected)).toBe(true);
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "zone.ts"), getModel("return false"));
      const result = runCli(directory, ["-strictThrows", "zone.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "zone.ts"),
        getModel('throw new Error("rejected " + (error instanceof RangeError))'),
      );
      const result = runCli(directory, ["-strictThrows", "zone.ts"]);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('the second argument was:\n"rejected true"');
    });
  });

  describe("checks a model whose top level throws as Node throws", () => {
    const getModel = (statement: string) =>
      `export const twice = (n: 0 | 1) => n * 2;\n${statement}\n`;

    it("agrees with Node", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "throws.ts"), getModel('throw new RangeError("boom");'));
      const node = runNode(directory, "throws.ts");
      expect(node.status).toBe(1);
      expect(node.stderr).toContain("RangeError: boom");
      const result = runCli(directory, ["throws.ts"]);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(
        'The first argument of Assert evaluated to FALSE; the second argument was:\n"boom"',
      );
    });

    it("rejects another result", () => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "throws.ts"), getModel("const isThrown = false;"));
      expect(runNode(directory, "throws.ts").status).toBe(0);
      const result = runCli(directory, ["throws.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain('"boom"');
    });
  });

  describe("checks a CommonJS model's exports as Node calls them", () => {
    const getModel = (limit: number, exported: string) =>
      `let count = 0;\nconst tick = () => {\n  count = count === 3 ? 0 : count + 1;\n};\nconst isBounded = () => count < ${limit};\n${exported}\n`;
    const runNodeModel = (directory: string) => {
      const result = spawnSync(
        process.execPath,
        [
          "-e",
          'const model = require("./model.cjs");\nconsole.log([1, 2, 3].some(() => (model.tick(), !model.isBounded())));',
        ],
        { cwd: directory, encoding: "utf8" },
      );
      return result.stdout.trim() === "" ? result.stderr : result.stdout.trim();
    };

    it.each([
      ["exports.tick = tick;\nexports.isBounded = isBounded;"],
      ["module.exports = { tick, isBounded };"],
      ["exports.tick = () => 0;\nmodule.exports = { tick, isBounded };\nexports.tick = () => 0;"],
      [
        "module.exports.tick = tick;\nexports = {};\nexports.tick = () => 0;\nmodule.exports.isBounded = isBounded;",
      ],
      ["module.exports = { tick: tick, isBounded: isBounded };"],
      ["exports.tick = () => tick();\nexports.isBounded = isBounded;"],
      ["module.exports = { tick() {\n  tick();\n}, isBounded };"],
      ["module.exports = { tick: function () {\n  tick();\n}, isBounded: () => isBounded() };"],
      [
        "exports.isBounded = () => true;\nexports.tick = tick;\nexports.isBounded = function () {\n  return isBounded();\n};",
      ],
      [
        "exports.tick = () => {\n  tick();\n  exports.isBounded = isBounded;\n};\nexports.isBounded = () => true;",
      ],
      [
        "exports.tick = function () {\n  new (class {\n    self = this;\n  })();\n  tick();\n};\nexports.isBounded = isBounded;",
      ],
    ])("agrees with Node where %s", (exported) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.cjs"), getModel(3, exported));
      expect(runNodeModel(directory)).toBe("true");
      expect(runCli(directory, ["model.cjs"]).stdout).toContain(
        "Error: Invariant isBounded is violated.",
      );
      writeFileSync(join(directory, "model.cjs"), getModel(4, exported));
      expect(runNodeModel(directory)).toBe("false");
      expect(runCli(directory, ["model.cjs"]).stdout).toContain("No error has been found");
    });

    it.each([["exports"], ["module.exports"]])(
      "shows the module's bindings in a trace where %s holds only named function expressions",
      (target) => {
        const directory = copyFixtures("passing");
        const getNamed = (limit: number) =>
          getModel(
            limit,
            `${target}.tick = function step() {\n  tick();\n};\n${target}.isBounded = function bounded() {\n  return isBounded();\n};`,
          );
        writeFileSync(join(directory, "model.cjs"), getNamed(3));
        expect(runNodeModel(directory)).toBe("true");
        const result = runCli(directory, ["model.cjs"]);
        expect(result.stdout).toContain("Error: Invariant isBounded is violated.");
        expect(result.stdout).toContain("\ncount = 3\n");
        expect(result.stdout).not.toContain("_ALIASEvalError");
        writeFileSync(join(directory, "model.cjs"), getNamed(4));
        expect(runNodeModel(directory)).toBe("false");
        expect(runCli(directory, ["model.cjs"]).stdout).toContain("No error has been found");
      },
    );

    it.each([["exports"], ["module.exports"]])(
      "checks in every state a check that reads %s, with -strictThrows",
      (target) => {
        const getChecked = (limit: number) =>
          getModel(
            3,
            `exports.tick = tick;\nexports.get = () => count;\nexports.check = function () {\n  if (${target}.get() > ${limit}) throw new Error("big");\n  return 1;\n};`,
          );
        // What Node's check throws, ticking the model's module up to three times.
        const getThrownInNode = (directory: string) =>
          spawnSync(
            process.execPath,
            [
              "-e",
              'const model = require("./model.cjs");\ntry {\n  [1, 2, 3].forEach(() => (model.tick(), model.check()));\n  console.log("nothing");\n} catch (error) {\n  console.log(error.message);\n}',
            ],
            { cwd: directory, encoding: "utf8" },
          ).stdout.trim();
        const directory = copyFixtures("passing");
        writeFileSync(join(directory, "model.cjs"), getChecked(2));
        expect(getThrownInNode(directory)).toBe("big");
        const result = runCli(directory, ["-strictThrows", "model.cjs"]);
        expect(result.stdout).toContain('the second argument was:\n"big"');
        writeFileSync(join(directory, "model.cjs"), getChecked(3));
        expect(getThrownInNode(directory)).toBe("nothing");
        expect(runCli(directory, ["-strictThrows", "model.cjs"]).stdout).toContain(
          "No error has been found",
        );
      },
    );

    // Node's TypeError names the caller's own expression, which no model has.
    it("stops where the key that a check calls holds no function", () => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "model.cjs"),
        getModel(
          4,
          "exports.tick = () => {\n  tick();\n  exports.isBounded = 1;\n};\nexports.isBounded = () => isBounded();",
        ),
      );
      expect(runNodeModel(directory)).toContain("TypeError: model.isBounded is not a function");
      const result = runCli(directory, ["model.cjs"]);
      expect(result.stdout).not.toContain("No error has been found");
      expect(result.stdout).toContain(
        "tla-ts can't call module.exports.isBounded, which holds no function as the call reads it",
      );
    });

    it.each([
      [
        "a getter gives",
        "module.exports = { get tick() {\n  return tick;\n}, isBounded };",
        "tla-ts can't check a function that module.exports sets without a binding that names it",
      ],
      [
        "its this is the caller's",
        "exports.tick = function () {\n  this.tick = tick;\n  tick();\n};\nexports.isBounded = isBounded;",
        "tla-ts can't call exports.tick as Node's callers do: its this is the object that each reads it from",
      ],
      [
        "its this is the caller's in a computed key",
        'exports.tick = function () {\n  ({ [(this.tick = tick, "key")]() {} });\n  tick();\n};\nexports.isBounded = isBounded;',
        "tla-ts can't call exports.tick as Node's callers do: its this is the object that each reads it from",
      ],
    ])("stops at a function that %s", (_value, exported, message) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "model.cjs"), getModel(3, exported));
      expect(runNodeModel(directory)).toBe("true");
      const result = runCli(directory, ["model.cjs"]);
      expect(result.stdout).not.toContain("No error has been found");
      expect(result.stderr).toContain(message);
    });
  });

  it.each([
    ["a function declaration", "function generate(value) {\n  return value.a.b;\n}"],
    ["an arrow function", "const generate = (value) => value.a.b;"],
  ])("stops at a module.exports that holds %s by its name", (_value, declaration) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "generate.cjs"), `${declaration}\nmodule.exports = generate;\n`);
    const result = runCli(directory, ["generate.cjs"]);
    expect(result.stdout).not.toContain("No error has been found");
    expect(result.status).toBe(255);
    expect(result.stderr).toContain(
      "tla-ts can't check a function that module.exports sets without a binding that names it, as exports.name = name names one",
    );
  });

  describe("checks a model whose exports change the state of a module it imports", () => {
    const STORE = [
      "let count: number = 0;",
      "const seen = new WeakMap<object, number>();",
      "const held = new WeakSet<object>();",
      "const cache = new Map<string, number>();",
      "exports.anchor = {};",
      "exports.bump = () => {\n  count = (count + 1) % 4;\n  return count;\n};",
      "exports.restore = () => {\n  const saved = count;\n  count = 3;\n  count = saved;\n  return saved;\n};",
      "exports.remember = (key: object) => {\n  seen.set(key, 3);\n  return 1;\n};",
      "exports.hold = (key: object) => {\n  held.add(key);\n  return 1;\n};",
      "exports.cached = (key: string) => {\n  if (!cache.has(key)) cache.set(key, key.length);\n  return cache.get(key);\n};",
      "exports.get = () => (seen.has(exports.anchor) || held.has(exports.anchor) ? 3 : count);",
      "",
    ].join("\n");
    const OWN = "let turns: number = 0;\nexport const turn = () => {\n  turns = 1 - turns;\n};\n";
    const getModel = (tick: string, own = "") =>
      `import { anchor, bump, cached, get, hold, remember, restore } from "./store.cts";\n${own}export const tick = ${tick};\nexport const isLow = () => get() < 3;\n`;
    // Whether Node, ticking the model's module three times, finds isLow false.
    const isViolatedInNode = (directory: string) =>
      spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)});\n[1, 2, 3].forEach(() => model.tick());\nconsole.log(model.isLow());`,
        ],
        { cwd: directory, encoding: "utf8" },
      ).stdout.trim() === "false";

    it.each([
      ["returns nothing", "() => {\n  bump();\n}", ""],
      ["returns a value", "() => bump()", ""],
      ["adds a WeakMap entry under a key that existed", "() => remember(anchor)", ""],
      ["adds a WeakSet entry that existed", "() => hold(anchor)", ""],
      ["returns a value and reads the model's state", "() => turns + bump()", OWN],
      ["adds a WeakMap entry and reads the model's state", "() => turns + remember(anchor)", OWN],
    ])("never passes where Node violates an invariant and an export %s", (_value, tick, own) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "store.cts"), STORE);
      writeFileSync(join(directory, "model.ts"), getModel(tick, own));
      expect(isViolatedInNode(directory)).toBe(true);
      const result = runCli(directory, ["model.ts"]);
      expect(result.stdout).not.toContain("No error has been found");
      expect(result.stdout).toContain("Error: Invariant isLow is violated.");
    });

    it.each([
      ["changes nothing", "() => get() + 1", ""],
      ["writes what it read back", "() => restore()", ""],
      ["adds a WeakMap entry under a key it makes", "() => remember({})", ""],
      ["adds a WeakSet entry that it makes", "() => hold({})", ""],
      ["fills a cache that a later call reads", '() => cached("ab")', ""],
      ["fills a cache and reads the model's state", '() => turns + cached("ab")', OWN],
    ])("checks an export that returns a value and %s", (_value, tick, own) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "store.cts"), STORE);
      writeFileSync(join(directory, "model.ts"), getModel(tick, own));
      expect(isViolatedInNode(directory)).toBe(false);
      const result = runCli(directory, ["model.ts"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("No error has been found");
    });
  });

  it.each([
    ["f", 2, []],
    ["$small", 2, []],
    ["f", 3, []],
    ["f", 2, ["-simulate", "num=10"]],
    ["f", 0, ["-simulate", "num=10"]],
    ["$small", 2, ["-dfid", "5"]],
    ["f", 0, ["-dfid", "5"]],
  ])(
    "names the invariant %s that holds below %i as the module exports it, with flags %j",
    (name, bound, flags) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "count.ts"),
        `let n = 0;\nexport const inc = () => {\n  if (n < 2) n++;\n};\nexport const ${name} = () => n < ${bound};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const m = await import("./count.ts");\nconst held = [m[${JSON.stringify(name)}]()];\nfor (let step = 0; step < 2; step++) {\n  m.inc();\n  held.push(m[${JSON.stringify(name)}]());\n}\nconsole.log(held.every(Boolean));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const isHeld = node.stdout.trim() === "true";
      const result = runCli(directory, [...flags, "count.ts"]);
      expect(result.status).toBe(isHeld ? 0 : 12);
      expect(result.stdout).toContain(
        isHeld ? "No error has been found" : `Error: Invariant ${name} is violated`,
      );
    },
  );

  it.each(
    [
      [
        "an inline function",
        "const handlers = { double: (value: number) => value * 2 };",
        "handlers.double(1)",
      ],
      ["an accessor", "const box = {\n  get value() {\n    return 2;\n  },\n};", "box.value"],
      ["what Object.freeze returns", "const config = Object.freeze({ max: 2 });", "config.max"],
      [
        "a __proto__ key",
        "const child = { __proto__: { inherited: 1 }, own: 1 };",
        "child.own + Object.getPrototypeOf(child).inherited",
      ],
      ["a Symbol key", 'const tagged = { [Symbol("tag")]: 1, count: 2 };', "tagged.count"],
      ["a Date", "const epoch = new Date(2);", "epoch.getTime()"],
      ["an array with holes", "const sparse = [1, , 2];", "sparse.length - 1"],
    ].flatMap((shape) => [
      [shape[0], shape[2], 2, shape[1]],
      [shape[0], shape[2], 1, shape[1]],
    ]),
  )(
    "checks a binding that keeps %s, where Node finds %s at most %i",
    (_label, value, bound, binding) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "kept.ts"),
        `${binding}\nexport const isKept = () => ${value} <= ${bound};\n`,
      );
      const node = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", 'console.log((await import("./kept.ts")).isKept());'],
        { cwd: directory, encoding: "utf8" },
      );
      const isKept = node.stdout.trim() === "true";
      const result = runCli(directory, ["kept.ts"]);
      expect(result.status).toBe(isKept ? 0 : 12);
      expect(result.stdout).toContain(
        isKept
          ? "No error has been found"
          : "Error: Invariant isKept is violated by the initial state:",
      );
    },
  );

  it.each(
    [
      ["Set<1 | 2>", "value.size", 2, "[new Set(), new Set([1]), new Set([2]), new Set([1, 2])]"],
      [
        "ReadonlySet<1 | 2>",
        "(value.has(1) ? 1 : 0) + value.size",
        3,
        "[new Set(), new Set([1]), new Set([2]), new Set([1, 2])]",
      ],
      [
        'Map<"k", 1 | 2>',
        'value.get("k") ?? 0',
        2,
        '[new Map(), new Map([["k", 1]]), new Map([["k", 2]])]',
      ],
      [
        'ReadonlyMap<"k", 1 | 2>',
        "value.size",
        1,
        '[new Map(), new Map([["k", 1]]), new Map([["k", 2]])]',
      ],
    ].flatMap((shape) => [
      [shape[0], shape[1], shape[2], shape[3]],
      [shape[0], shape[1], Number(shape[2]) - 1, shape[3]],
    ]),
  )(
    "checks a parameter of type %s, where %s is at most %i as Node finds",
    (type, value, bound, values) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "count.ts"),
        `export const count = (value: ${type}): number => {\n  const result = ${value};\n  if (result > ${bound}) throw new RangeError("over");\n  return result;\n};\n`,
      );
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { count } = await import("./count.ts");\nconsole.log(${values}.every((value) => {\n  try {\n    count(value);\n    return true;\n  } catch {\n    return false;\n  }\n}));`,
        ],
        { cwd: directory, encoding: "utf8" },
      );
      const isCounted = node.stdout.trim() === "true";
      const result = runCli(directory, ["-strictThrows", "count.ts"]);
      expect(result.status).toBe(isCounted ? 0 : 10);
      expect(result.stdout).toContain(isCounted ? "No error has been found" : "count throws: over");
    },
  );
});
