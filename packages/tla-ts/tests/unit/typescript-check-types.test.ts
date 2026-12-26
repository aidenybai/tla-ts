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
    name: "a promise that is fulfilled when an async function returns it",
    getSource: (value: string) =>
      `const load = async (text: string): Promise<number> => JSON.parse(text);\nexport const read = async () => Number(await load('${value}'));\n`,
    expression: "await model.read()",
    honest: "1",
    lie: '"1"',
    node: "1",
    text: 'load returns "1", outside its return type Promise<number>',
    at: "model.ts:1",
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

const STOPS = [
  {
    name: "async frames of a stack",
    source:
      'import { label } from "./label.ts";\nconst load = async (): Promise<string> => {\n  await null;\n  return String(new Error(label).stack);\n};\nconst outer = async (): Promise<string> => {\n  const text = await load();\n  return text;\n};\nexport const read = async () => (await outer()).length;\n',
    status: 75,
    text: "tla-ts can't read an error's stack, as it can't tell the frames that Node writes in it",
  },
  {
    name: "a comparison of the clock's time",
    source: "const now = (): number => Date.now();\nexport const isLate = () => now() > 5;\n",
    status: 75,
    text: "tla-ts can't tell which way a comparison of times the host's clock gives goes",
  },
  {
    name: "a random value that is shown",
    source:
      "const pick = (): number => Math.random();\nexport const read = () => String(pick());\n",
    status: 75,
    text: "tla-ts can't read a value made from Math.random",
  },
  {
    name: "Error.prepareStackTrace",
    source:
      'const read = (error: Error): string => {\n  Error.prepareStackTrace = () => 1;\n  return String(error.stack);\n};\nexport const get = () => read(new Error("a"));\n',
    status: 75,
    text: "tla-ts can't run a program's Error.prepareStackTrace",
  },
  {
    name: "a registry that the host's collector calls",
    source:
      "const watch = (target: object): number => {\n  new FinalizationRegistry((value: number) => console.log(value)).register(target, 1);\n  return 1;\n};\nexport const read = () => watch({});\n",
    status: 75,
    text: "tla-ts can't tell when the host collects a registered target",
  },
  {
    name: "a legacy static property of RegExp",
    source:
      'const match = (text: string): string => {\n  /a/.test(text);\n  return (RegExp as any).$1;\n};\nexport const read = () => match("a");\n',
    status: 75,
    text: "tla-ts can't read or set a legacy static property of RegExp",
  },
  {
    name: "a rejection with no handler",
    source:
      'const load = async (): Promise<number> => {\n  await null;\n  throw new TypeError("no");\n};\nexport const read = () => {\n  void load();\n  return 1;\n};\n',
    status: 10,
    text: "a promise is left rejected with no handler: no",
  },
  {
    name: "a rejection with no handler in a later step",
    source:
      'let fail: (reason: Error) => void = () => {};\nlet isFailed = false;\nconst wait = async (): Promise<number> =>\n  new Promise<number>((_resolve, reject) => {\n    fail = reject;\n  });\nexport const begin = () => {\n  void wait();\n};\nexport const finish = () => {\n  fail(new TypeError("no"));\n  isFailed = true;\n};\nexport const isFine = () => typeof isFailed === "boolean";\n',
    status: 14,
    text: "finish throws: a promise is left rejected with no handler: no",
  },
  {
    name: "an invariant that a step breaks after an await",
    source:
      "let count = 0;\nconst next = async (value: number): Promise<number> => (value + 1) % 4;\nexport const add = async () => {\n  count = await next(count);\n};\nexport const isLow = () => count < 3;\n",
    status: 12,
    text: "Invariant isLow is violated.",
  },
];

const getCounts = (output: string) => output.match(/^\d+ states generated.*$/m)?.[0];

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

  it.each(STOPS)("still stops at $name", (entry) => {
    const directory = writeModel(entry.source);
    writeFileSync(join(directory, "label.ts"), 'export const label = "late";\n');
    const plain = runCli(directory, ["model.ts"]);
    const checked = checkTypes(directory);
    for (const result of [plain, checked]) {
      expect(result.stdout).toContain(entry.text);
      expect(result.status).toBe(entry.status);
    }
    expect(getCounts(checked.stdout)).toBe(getCounts(plain.stdout));
  });

  it.each([
    ["fulfills", "release(1)", "1"],
    ["rejects", "refuse(1)", "Promise.reject(1)"],
  ])("adds no state for a promise that a later step %s", (_verb, settle, value) => {
    const directory = writeModel(
      `const idle = (_value: number) => {};\nlet release = idle;\nlet refuse = idle;\nlet kept: Promise<number> | undefined;\nconst wait = async (): Promise<number> =>\n  new Promise<number>((resolve, reject) => {\n    release = resolve;\n    refuse = reject;\n  });\nconst settled = async (): Promise<number> => {\n  const value: number | Promise<never> = ${value};\n  return value;\n};\nconst keep = (promise: Promise<number>) => {\n  promise.catch(() => {});\n  kept = promise;\n};\nexport const begin = () => keep(wait());\nexport const finish = () => {\n  ${settle};\n  release = idle;\n  refuse = idle;\n};\nexport const start = () => {\n  keep(settled());\n  release = idle;\n  refuse = idle;\n};\nexport const isKept = () => kept === undefined || kept instanceof Promise;\n`,
    );
    const plain = runCli(directory, ["model.ts"]);
    const checked = checkTypes(directory);
    expect([plain.status, checked.status]).toEqual([0, 0]);
    expect(getCounts(plain.stdout)).toContain(", 3 distinct states found");
    expect(getCounts(checked.stdout)).toBe(getCounts(plain.stdout));
  });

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

  describe("names the functions whose returned values only the flag checks", () => {
    const NOTE =
      "tla-ts checks the declared return type of these functions only with -checkTypes: ";
    const NAMES = "const names: Record<string, any> = { a: 1 };\n";
    const CLASS = "export class Store {\n  ";

    it.each([
      {
        name: "a function that writes state",
        shownName: "add",
        source: `let count = 0;\n${NAMES}export const add = (key: "a" | "b"): number => {\n  count = (count + 1) % 3;\n  return names[key];\n};\n`,
        expression: 'typeof model.add("b")',
        node: "undefined",
      },
      {
        name: "a function that reads state",
        shownName: "read",
        source: `let key: "a" | "b" = "a";\n${NAMES}export const move = () => {\n  key = key === "a" ? "b" : "a";\n};\nexport const read = (): number => names[key];\n`,
        expression: "(model.move(), typeof model.read())",
        node: "undefined",
      },
      {
        name: "a class method",
        shownName: "Store.read",
        source: `${NAMES}${CLASS}read(key: "a" | "b"): number {\n    return names[key];\n  }\n}\n`,
        expression: 'typeof new model.Store().read("b")',
        node: "undefined",
      },
      {
        name: "an async method",
        shownName: "Store.load",
        source: `${NAMES}${CLASS}async load(key: "a" | "b"): Promise<number> {\n    return names[key];\n  }\n}\n`,
        expression: 'typeof await new model.Store().load("b")',
        node: "undefined",
      },
      {
        name: "an async function that writes state",
        shownName: "load",
        source: `let count = 0;\n${NAMES}export const load = async (key: "a" | "b"): Promise<number> => {\n  count = (count + 1) % 3;\n  return names[key];\n};\n`,
        expression: 'typeof await model.load("b")',
        node: "undefined",
      },
    ])("$name", (entry) => {
      const directory = writeModel(entry.source);
      expect(runNode(directory, entry.expression)).toBe(JSON.stringify(entry.node));
      const plain = runCli(directory, ["model.ts"]);
      expect(plain.stdout).toContain(`${NOTE}${entry.shownName}\n`);
      expect(plain.stdout).toContain("Model checking completed. No error has been found.");
      expect(plain.status).toBe(0);
      const checked = checkTypes(directory);
      expect(checked.stdout).not.toContain(NOTE);
      expect(checked.stdout).toContain(`${entry.shownName} returns undefined, outside`);
      expect(checked.status).toBe(14);
    });

    it("lists them on one line, without the functions that need no note", () => {
      const directory = writeModel(
        `let count = 0;\n${NAMES}export const add = (key: "a"): number => {\n  count = (count + 1) % 3;\n  return names[key];\n};\nexport const reset = (): void => {\n  count = 0;\n};\nexport const clear = async (): Promise<void> => {\n  count = 0;\n};\nexport const next = () => {\n  count = (count + 1) % 3;\n  return count;\n};\nexport const getAny = (): any => count;\nexport const isSmall = (): boolean => count < 3;\n/** @constraint */\nexport const isKept = (): boolean => count < 3;\nexport const double = (value: 1 | 2): number => value * 2;\n${CLASS}read(key: "a"): number {\n    return names[key];\n  }\n}\n`,
      );
      const result = runCli(directory, ["model.ts"]);
      expect(result.stdout.split("\n").filter((line) => line.startsWith(NOTE))).toEqual([
        `${NOTE}add, Store.read`,
      ]);
      expect(result.status).toBe(0);
    });

    it("leaves out a function that isn't async and returns a promise, whose settled value the flag doesn't check either", () => {
      const directory = writeModel(
        `let count = 0;\n${NAMES}export const load = (key: "a" | "b"): Promise<number> => {\n  count = (count + 1) % 3;\n  return Promise.resolve(names[key]);\n};\nexport const wait = (key: "a" | "b"): Promise<number> | number => {\n  count = (count + 1) % 3;\n  return names[key];\n};\n${CLASS}read(key: "a" | "b"): Promise<number> {\n    return Promise.resolve(names[key]);\n  }\n}\n`,
      );
      expect(runNode(directory, 'typeof await model.load("b")')).toBe('"undefined"');
      expect(runCli(directory, ["model.ts"]).stdout).not.toContain(NOTE);
    });
  });
});
