import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const writeModel = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), source);
  return directory;
};

const runNode = (directory: string, expression: string) =>
  spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); console.log(JSON.stringify(${expression}));`,
    ],
    { cwd: directory, encoding: "utf8" },
  ).stdout.trim();

const checkTypes = (directory: string) => runCli(directory, ["-checkTypes", "model.ts"]);

const USER = "interface User { id: number; name: string }\n";

const CASES = [
  {
    name: "a return",
    getSource: (value: string) =>
      `${USER}const parse = (text: string): User => {\n  return JSON.parse(text);\n};\nexport const read = () => parse('${value}').id;\n`,
    expression: "model.read()",
    honest: '{"id":1,"name":"a"}',
    lie: '{"id":1}',
    node: "1",
    text: "parse returns [id |-> 1] whose name is undefined, outside its return type User",
    at: "model.ts:3",
  },
  {
    name: "an argument",
    getSource: (value: string) =>
      `const half = (\n  n: number,\n) => n / 2;\nexport const read = () => {\n  return half(${value} as any);\n};\n`,
    expression: "model.read()",
    honest: "2",
    lie: '"2"',
    node: "1",
    text: 'half is called with "2", outside the type number of its parameter n',
    at: "model.ts:5",
  },
  {
    name: "an argument that a built-in passes",
    getSource: (value: string) =>
      `const half = (\n  n: number,\n) => n / 2;\nexport const read = () =>\n  ([${value}] as any[]).map(half)[0];\n`,
    expression: "model.read()",
    honest: "2",
    lie: '"2"',
    node: "1",
    text: 'half is called with "2", outside the type number of its parameter n',
    at: "model.ts:2",
  },
  {
    name: "a rest argument",
    getSource: (value: string) =>
      `const count = (first: string, last = "z", ...rest: string[]) => first + last + rest.length;\nexport const read = () => count("a", undefined, "b", ${value} as any);\n`,
    expression: "model.read()",
    honest: '"3"',
    lie: "3",
    node: '"az2"',
    text: "count is called with 3, outside the type of an element of string[], its parameter rest",
    at: "model.ts:2",
  },
  {
    name: "a cast through unknown",
    getSource: (value: string) =>
      `interface Item { id: number }\nexport const read = () =>\n  Number((JSON.parse('${value}') as unknown as Item).id);\n`,
    expression: "model.read()",
    honest: '{"id":1}',
    lie: '{"id":"1"}',
    node: "1",
    text: '[id |-> "1"] whose id is "1" is cast to Item, a type that it is outside',
    at: "model.ts:3",
  },
  {
    name: "the primitive part of a brand",
    getSource: (value: string) =>
      `type UserId = number & { readonly __brand: "UserId" };\nconst make = (text: string): UserId => JSON.parse(text);\nexport const read = () => Number(make('${value}'));\n`,
    expression: "model.read()",
    honest: "1",
    lie: '"1"',
    node: "1",
    text: 'make returns "1", outside its return type UserId',
    at: "model.ts:2",
  },
  {
    name: "what an async function's promise holds",
    getSource: (value: string) =>
      `const load = async (text: string): Promise<number> => {\n  await null;\n  return JSON.parse(text);\n};\nexport const read = async () => Number(await load('${value}'));\n`,
    expression: "await model.read()",
    honest: "1",
    lie: '"1"',
    node: "1",
    text: 'load returned a promise that later settled to "1", outside its return type Promise<number>',
    at: "model.ts:1",
  },
  {
    name: "a promise that an async function returns before it settles",
    getSource: (value: string) =>
      `const wait = (value: unknown): Promise<any> =>\n  new Promise((resolve) => queueMicrotask(() => resolve(value)));\nconst load = async (): Promise<number> => wait(${value});\nexport const read = async () => Number(await load());\n`,
    expression: "await model.read()",
    honest: "1",
    lie: '"1"',
    node: "1",
    text: 'load returned a promise that later settled to "1", outside its return type Promise<number>',
    at: "model.ts:3",
  },
];

describe("-checkTypes", () => {
  describe.each(CASES)("$name", (entry) => {
    it("fails where the value is outside its type", () => {
      const directory = writeModel(entry.getSource(entry.lie));
      expect(runNode(directory, entry.expression)).toBe(entry.node);
      const result = checkTypes(directory);
      expect(result.stdout).toContain(entry.text.replaceAll('"', '\\"'));
      expect(result.stdout).toContain(`at |-> "${entry.at}"`);
      expect(result.status).toBe(10);
    });

    it("passes without the flag", () => {
      const directory = writeModel(entry.getSource(entry.lie));
      expect(runCli(directory, ["model.ts"]).status).toBe(0);
    });

    it("passes where the value holds its type", () => {
      const directory = writeModel(entry.getSource(entry.honest));
      expect(runNode(directory, entry.expression)).toBe(entry.node);
      const result = checkTypes(directory);
      expect(result.stdout).toContain("Model checking completed. No error has been found.");
      expect(result.status).toBe(0);
    });
  });

  it.each([
    ["right", "wrong"],
    ["wrong", "right"],
  ])(
    "checks the %s and the %s type of two functions that return one pending promise",
    (first, second) => {
      const directory = writeModel(
        `const shared = (): Promise<any> =>\n  new Promise((resolve) => queueMicrotask(() => resolve("1")));\nconst right = async (value: Promise<any>): Promise<string> => value;\nconst wrong = async (value: Promise<any>): Promise<number> => value;\nexport const read = async () => {\n  const value = shared();\n  const results = [${first}(value), ${second}(value)];\n  return (await Promise.all(results)).length;\n};\n`,
      );
      expect(runNode(directory, "await model.read()")).toBe("2");
      expect(runCli(directory, ["model.ts"]).status).toBe(0);
      const result = checkTypes(directory);
      expect(result.stdout).toContain(
        'wrong returned a promise that later settled to \\"1\\", outside its return type Promise<number>',
      );
      expect(result.status).toBe(10);
    },
  );

  describe("a step", () => {
    const source =
      'let count = 0;\nconst half = (n: number): number => n / 2;\nexport const add = (by: 1 | 2) => {\n  count = half(("" + by) as any);\n};\n';

    it("fails with status 14", () => {
      const directory = writeModel(source);
      expect(runNode(directory, "model.add(1) ?? 0")).toBe("0");
      const result = checkTypes(directory);
      expect(result.stdout).toContain(
        'half is called with \\"1\\", outside the type number of its parameter n',
      );
      expect(result.stdout).toContain('at |-> "model.ts:4"');
      expect(result.status).toBe(14);
    });

    it("passes without the flag", () => {
      expect(runCli(writeModel(source), ["model.ts"]).status).toBe(0);
    });
  });

  it("names each function that isn't async and returns a promise, whose settled value it doesn't check", () => {
    const directory = writeModel(
      'const load = (): Promise<number> => Promise.resolve<any>("1");\nfunction wait(): Promise<string> | string {\n  return "a";\n}\nconst parse = async (): Promise<number> => 1;\nconst fetchAny = (): Promise<any> => Promise.resolve(1);\nconst pass = <T>(value: T): T => value;\nexport const read = async () =>\n  [await load(), await wait(), await parse(), await fetchAny(), pass(1)].length;\n',
    );
    const result = checkTypes(directory);
    expect(result.stdout).toContain(
      "where a function that isn't async returns the promise: load (model.ts:1), wait (model.ts:2)\n",
    );
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
    expect(runCli(directory, ["model.ts"]).stdout).not.toContain("isn't async");
  });

  it("notes a brand once, whose own part no value holds", () => {
    const directory = writeModel(
      'type UserId = number & { readonly __brand: "UserId" };\nconst make = (id: number): UserId => id as UserId;\nexport const read = () => Number(make(1));\n',
    );
    expect(
      checkTypes(directory).stdout.split(
        "tla-ts checks only the primitive part of the type UserId",
      ),
    ).toHaveLength(2);
  });

  it("notes no brand for a string intersected with the empty object type", () => {
    const directory = writeModel(
      'type Name = "a" | (string & {});\nconst greet = (name: Name): string => name;\nexport const read = () => greet("b");\n',
    );
    const result = checkTypes(directory);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.stdout).not.toContain("primitive part");
    expect(result.status).toBe(0);
  });
});
