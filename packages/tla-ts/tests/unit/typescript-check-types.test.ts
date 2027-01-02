import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness } from "./step-engine-harness";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const harness = createStepEngineHarness();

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
  {
    name: "what a promise that a function returns holds",
    getSource: (value: string) =>
      `const load = (text: string): Promise<number> => {\n  return Promise.resolve(JSON.parse(text));\n};\nexport const read = async () => Number(await load('${value}'));\n`,
    expression: "await model.read()",
    honest: "1",
    lie: '"1"',
    node: "1",
    text: 'load returns "1", outside its return type Promise<number>',
    at: "model.ts:2",
  },
  {
    name: "what a promise that a function returns settles to later",
    getSource: (value: string) =>
      `const load = (text: string): Promise<number> => {\n  return new Promise<any>((resolve) => queueMicrotask(() => resolve(JSON.parse(text))));\n};\nexport const read = async () => Number(await load('${value}'));\n`,
    expression: "await model.read()",
    honest: "1",
    lie: '"1"',
    node: "1",
    text: 'load returned a promise that later settled to "1", outside its return type Promise<number>',
    at: "model.ts:1",
  },
  {
    name: "what a promise in a union return type holds",
    getSource: (value: string) =>
      `const load = (text: string): Promise<number> | string =>\n  text === "" ? text : Promise.resolve(JSON.parse(text));\nexport const read = async () => Number(await load('${value}')) + Number(load(""));\n`,
    expression: "await model.read()",
    honest: "1",
    lie: '"1"',
    node: "1",
    text: 'load returns "1", outside its return type Promise<number> | string',
    at: "model.ts:2",
  },
];

const BOX =
  "class Box {\n  static size: number = 1;\n  value = 1;\n  read() {\n    return this.value;\n  }\n}\nclass Small extends Box {\n  size = 2;\n}\n";

const REPLACE_READ = "(Box.prototype as any).read = 1;\n";

const MAKER =
  "interface Maker {\n  new (): { size: number };\n  prototype: { size: number };\n}\nfunction Make() {}\n";

const PASSES = [
  {
    name: "a class where the type names the class, one it extends or one of several types",
    source: `${BOX}export const getBox = (): typeof Box => Box;\nexport const getSmall = (): typeof Box => Small;\nexport const getList = (): (typeof Box)[] => [Box, Small];\nexport const getEither = (): Box | typeof Box | 1 => Box;\n`,
    expression:
      "[model.getBox().name, model.getSmall().name, model.getList().length, model.getEither().name]",
    node: '["Box","Small",2,"Box"]',
  },
  {
    name: "a class where a mapped type lists the class's properties",
    source: `${BOX}const same = <T extends typeof Box>(value: T): Readonly<T> => value;\nexport const getReadonly = (): Readonly<typeof Box> => Box;\nexport const getPicked = (): Pick<typeof Box, "prototype"> => Box;\nexport const getPartial = (): Partial<typeof Box> => Box;\nexport const getNone = (): Partial<typeof Box> => ({});\nexport const getSame = () => same(Box).name;\n`,
    expression:
      "[model.getReadonly().name, model.getPicked().name, model.getPartial().name, model.getNone(), model.getSame()]",
    node: '["Box","Box","Box",{},"Box"]',
  },
  {
    name: "a class that is abstract, extends a built-in class or has accessors and private members",
    source:
      "interface Drawable {\n  draw(): number;\n}\ninterface Shape extends Drawable {}\nabstract class Shape {\n  abstract getArea(): number;\n}\nclass Fault extends Error {\n  code = 1;\n}\nclass Counter {\n  #count = { size: 1 };\n  private step = 1;\n  get size(): number {\n    return this.#count.size * this.step;\n  }\n}\nexport const getShape = (): typeof Shape => Shape;\nexport const getFault = (): typeof Fault => Fault;\nexport const getCounter = (): typeof Counter => Counter;\n",
    expression: "[model.getShape().name, model.getFault().name, model.getCounter().name]",
    node: '["Shape","Fault","Counter"]',
  },
  {
    name: "an object whose prototype is a primitive that a class without fields allows",
    source:
      'class Shape {\n  toString() {\n    return "";\n  }\n}\nexport const get = (): typeof Shape => ({ prototype: "a" }) as any;\n',
    expression: "model.get().prototype",
    node: '"a"',
  },
  {
    name: "a function whose own prototype holds the type that an interface gives it",
    source: `${MAKER}Make.prototype = { size: 1 };\nexport const get = (): Maker => Make as any;\n`,
    expression: "model.get().prototype.size",
    node: "1",
  },
  {
    name: "a promise that never settles",
    source:
      "const wait = (): Promise<number> => new Promise<any>(() => {});\nexport const read = () => {\n  void wait();\n  return 1;\n};\n",
    expression: "model.read()",
    node: "1",
  },
  {
    name: "a promise that is rejected",
    source:
      'const load = (): Promise<number> => Promise.reject("1");\nconst wait = (): Promise<number> => new Promise((_resolve, reject) => queueMicrotask(() => reject("2")));\nexport const read = async () => (await load().catch(String)) + (await wait().catch(String));\n',
    expression: "await model.read()",
    node: '"12"',
  },
  {
    name: "a thenable that isn't a Promise",
    source:
      'const load = (): PromiseLike<number> => ({ then: (resolve: any) => resolve("1") }) as any;\nexport const read = async () => Number(await load());\n',
    expression: "await model.read()",
    node: "1",
  },
  {
    name: "a promise whose return type also has a type that holds every object",
    source:
      'const load = (): Promise<number> | object => Promise.resolve("1");\nexport const read = async () => Number(await load());\n',
    expression: "await model.read()",
    node: "1",
  },
];

const WRONG_CLASSES = [
  {
    name: "a class whose static field is outside its type",
    source: `${BOX}(Box as any).size = "a";\nexport const get = (): typeof Box => Box;\n`,
    expression: "model.get().size",
    node: '"a"',
    text: 'get returns a function whose size is "a", outside its return type typeof Box',
  },
  {
    name: "a class whose method was replaced",
    source: `${BOX}${REPLACE_READ}export const get = (): typeof Box => Box;\n`,
    expression: "model.get().prototype.read",
    node: "1",
    text: "get returns a function whose prototype.read is 1, outside its return type typeof Box",
  },
  {
    name: "a class whose inherited method was replaced",
    source: `${BOX}${REPLACE_READ}export const get = (): typeof Small => Small;\n`,
    expression: "model.get().prototype.read",
    node: "1",
    text: "get returns a function whose prototype.read is 1, outside its return type typeof Small",
  },
  {
    name: "a class without a method that a declared class has",
    source:
      "declare class Shape {\n  size: number;\n  getArea(): number;\n}\nconst Made = class {\n  size = 1;\n};\nexport const get = (): typeof Shape => Made as any;\n",
    expression: "typeof model.get().prototype.getArea",
    node: '"undefined"',
    text: "get returns a function whose prototype.getArea is undefined, outside its return type typeof Shape",
  },
  {
    name: "an abstract class whose method from a built-in class was replaced",
    source:
      "abstract class Bag extends Set<number> {\n  level = 1;\n}\n(Bag.prototype as any).add = 1;\nexport const get = (): typeof Bag => Bag;\n",
    expression: "model.get().prototype.add",
    node: "1",
    text: "get returns a function whose prototype.add is 1, outside its return type typeof Bag",
  },
  {
    name: "a class without a method that an interface of the same name gives it",
    source:
      "interface Shape {\n  getArea(): number;\n}\nclass Shape {\n  size = 1;\n}\nexport const get = (): typeof Shape => Shape;\n",
    expression: "typeof model.get().prototype.getArea",
    node: '"undefined"',
    text: "get returns a function whose prototype.getArea is undefined, outside its return type typeof Shape",
  },
  {
    name: "a class whose method was replaced, where the type is mapped",
    source: `${BOX}${REPLACE_READ}export const get = (): Partial<typeof Box> => Box;\n`,
    expression: "model.get().prototype.read",
    node: "1",
    text: "get returns a function whose prototype.read is 1, outside its return type Partial<typeof Box>",
  },
  {
    name: "a function whose own prototype is outside the type that an interface gives it",
    source: `${MAKER}Make.prototype = { size: "a" };\nexport const get = (): Maker => Make as any;\n`,
    expression: "model.get().prototype.size",
    node: '"a"',
    text: 'get returns a function whose prototype.size is "a", outside its return type Maker',
  },
  {
    name: "an object whose prototype is outside a mapped type that gives it another type",
    source: `${BOX}export const get = (): { [Key in keyof typeof Box]: string } =>\n  JSON.parse('{"prototype":1,"size":"a"}');\n`,
    expression: "model.get().prototype",
    node: "1",
    text: 'get returns [size |-> "a", prototype |-> 1] whose prototype is 1, outside its return type { [Key in keyof typeof Box]: string }',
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

const PROJECTS = [
  { name: "strictNullChecks off", options: { strictNullChecks: false }, isChecked: false },
  {
    name: "strict on and strictNullChecks off",
    options: { strict: true, strictNullChecks: false },
    isChecked: false,
  },
  { name: "strict off", options: { strict: false }, isChecked: false },
  {
    name: "strict off and strictNullChecks on",
    options: { strict: false, strictNullChecks: true },
    isChecked: true,
  },
  { name: "neither strict nor strictNullChecks", options: {}, isChecked: true },
  { name: "no tsconfig.json", options: undefined, isChecked: true },
];

const getCounts = (output: string) => output.match(/^\d+ states generated.*$/m)?.[0];

const STRING_METHODS =
  "charAt concat trim trimStart trimEnd toLowerCase toUpperCase toLocaleLowerCase toLocaleUpperCase slice substring substr repeat padStart padEnd normalize replace replaceAll toString valueOf anchor big blink bold fixed fontcolor fontsize italics link small".split(
    " ",
  );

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
    ["async ", "right", "wrong"],
    ["async ", "wrong", "right"],
    ["", "right", "wrong"],
    ["", "wrong", "right"],
  ])(
    "checks two %sfunctions that return one pending promise, the %s one and then the %s one",
    (keyword, first, second) => {
      const directory = writeModel(
        `const shared = (): Promise<any> =>\n  new Promise((resolve) => queueMicrotask(() => resolve("1")));\nconst right = ${keyword}(value: Promise<any>): Promise<string> => value;\nconst wrong = ${keyword}(value: Promise<any>): Promise<number> => value;\nexport const read = async () => {\n  const value = shared();\n  const results = [${first}(value), ${second}(value)];\n  return (await Promise.all(results)).length;\n};\n`,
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

  it.each(PASSES)("passes $name", (entry) => {
    const directory = writeModel(entry.source);
    expect(runNode(directory, entry.expression)).toBe(entry.node);
    const plain = runCli(directory, ["model.ts"]);
    const checked = checkTypes(directory);
    expect([plain.status, checked.status]).toEqual([0, 0]);
    expect(getCounts(checked.stdout)).toBe(getCounts(plain.stdout));
  });

  it.each(WRONG_CLASSES)("fails where a function returns $name", (entry) => {
    const directory = writeModel(entry.source);
    expect(runNode(directory, entry.expression)).toBe(entry.node);
    const result = checkTypes(directory);
    expect(result.stdout).toContain(entry.text.replaceAll('"', '\\"'));
    expect(result.status).toBe(10);
  });

  it("passes a class of a declared module that sets a method on each instance", () => {
    const directory = writeModel(
      'import { Shape } from "./shape.js";\nexport const get = (): Readonly<typeof Shape> => Shape;\n',
    );
    writeFileSync(join(directory, "shape.js"), "export class Shape {\n  draw = () => 1;\n}\n");
    writeFileSync(
      join(directory, "shape.d.ts"),
      "export declare class Shape {\n  draw(): number;\n}\n",
    );
    expect(runNode(directory, "typeof model.get().prototype.draw")).toBe('"undefined"');
    const result = checkTypes(directory);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
  });

  describe("a promise that several steps return", () => {
    const getSource = (steps: string) =>
      `const idle = (_value: any) => {};\nlet release = idle;\nlet stored: Promise<any> = new Promise((resolve) => {\n  release = resolve;\n});\nlet calls = 0;\nconst first = (): Promise<number> => stored;\nconst second = (): Promise<number> => stored;\n${steps}`;
    const calls =
      "export const callFirst = () => {\n  if (calls === 2) return;\n  void first();\n  calls++;\n};\nexport const callSecond = () => {\n  if (calls === 2) return;\n  void second();\n  calls++;\n};\n";
    const getFinish = (value: string) =>
      `export const finish = () => {\n  release(${value});\n  release = idle;\n};\nexport const isFew = () => calls <= 2;\n`;

    it("fails where a later step settles it to a value outside the type", () => {
      const directory = writeModel(getSource(calls + getFinish('"1"')));
      expect(runNode(directory, "[model.callFirst(), model.finish(), model.isFew()][2]")).toBe(
        "true",
      );
      expect(runCli(directory, ["model.ts"]).status).toBe(0);
      const result = checkTypes(directory);
      expect(result.stdout).toContain(
        'first returned a promise that later settled to \\"1\\", outside its return type Promise<number>',
      );
      expect(result.stdout).toContain('at |-> "model.ts:7"');
      expect(result.status).toBe(14);
    });

    it("differs by the functions that returned it, whatever their order, until it settles", () => {
      const directory = writeModel(getSource(calls + getFinish("1")));
      const plain = runCli(directory, ["model.ts"]);
      const checked = checkTypes(directory);
      expect([plain.status, checked.status]).toEqual([0, 0]);
      expect(getCounts(plain.stdout)).toContain(", 6 distinct states found");
      expect(getCounts(checked.stdout)).toContain(", 9 distinct states found");
    });
  });

  it.each([
    ["an invariant", "isFew = (): boolean => {\n  void first();\n  return calls < 3;"],
    [
      "a function with a parameter",
      'getSize = (text: "a" | "b"): number => {\n  void first();\n  return text.length;',
    ],
  ])("lets %s that changes nothing call the functions", (_name, check) => {
    const directory = writeModel(
      `const stored: Promise<any> = new Promise(() => {});\nlet calls = 0;\nconst first = (): Promise<number> => stored;\nexport const add = () => {\n  calls = (calls + 1) % 3;\n};\nexport const ${check}\n};\n`,
    );
    const plain = runCli(directory, ["model.ts"]);
    const checked = checkTypes(directory);
    expect([plain.status, checked.status]).toEqual([0, 0]);
    expect(getCounts(plain.stdout)).toContain(", 3 distinct states found");
    expect(getCounts(checked.stdout)).toBe(getCounts(plain.stdout));
  });

  it.each(["default", "differential"] as const)(
    "compiles to a spec that defines each operator before it uses it, with %s native steps",
    async (mode) => {
      const result = await harness.checkModel(
        "let stored: Promise<any> = new Promise(() => {});\nlet calls = 0;\nconst first = (): Promise<number> => stored;\nexport const add = () => {\n  calls = (calls + 1) % 3;\n};\nexport const isFew = (): boolean => {\n  void first();\n  return calls < 3;\n};\n",
        mode,
        "spec.ts",
        undefined,
        { isTypeChecked: true },
      );
      expect([result.message, result.status, result.distinct]).toEqual([undefined, "success", 3]);
    },
  );

  it("fails where only a class's check returned a promise that a later step settles", () => {
    const directory = writeModel(
      'export class Store {\n  private release = (_value: any) => {};\n  private stored: Promise<any> = new Promise<any>((resolve) => {\n    this.release = resolve;\n  });\n  private isDone = false;\n  private load(): Promise<number> {\n    return this.stored;\n  }\n  finish() {\n    if (this.isDone) return;\n    this.isDone = true;\n    this.release("1");\n    this.stored = Promise.resolve(1);\n  }\n  isFine(): boolean {\n    void this.load();\n    return true;\n  }\n}\n',
    );
    expect(
      runNode(
        directory,
        "((store) => [store.isFine(), store.finish(), store.isFine()][2])(new model.Store())",
      ),
    ).toBe("true");
    expect(runCli(directory, ["model.ts"]).status).toBe(0);
    const result = checkTypes(directory);
    expect(result.stdout).toContain(
      'Store.load returned a promise that later settled to \\"1\\", outside its return type Promise<number>',
    );
    expect(result.stdout).toContain("State 2: <Store_isFine");
    expect(result.status).toBe(14);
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

  describe.each(PROJECTS)("a project with $name", (project) => {
    const writeProject = () => {
      const directory = writeModel("export const find = (): number => null;\n");
      if (project.options !== undefined) {
        writeFileSync(
          join(directory, "tsconfig.json"),
          JSON.stringify({ compilerOptions: project.options, files: ["model.ts"] }),
        );
      }
      return directory;
    };

    it("follows its null checks with the flag", () => {
      const result = checkTypes(writeProject());
      expect(result.stdout.includes("find returns null, outside its return type number")).toBe(
        project.isChecked,
      );
      expect(
        result.stdout.includes(
          "tla-ts checks no type of this program, whose TypeScript project turns strictNullChecks off\n",
        ),
      ).toBe(!project.isChecked);
      expect(result.status).toBe(project.isChecked ? 10 : 0);
    });

    it("follows its null checks without the flag", () => {
      const result = runCli(writeProject(), ["model.ts"]);
      expect(
        result.stdout.includes("find returns null, outside its declared return type number"),
      ).toBe(project.isChecked);
      expect(result.stdout).not.toContain("tla-ts checks no type of this program");
      expect(result.status).toBe(0);
    });
  });

  it("fails where a function returns a value outside the type that a check gives its type parameter", () => {
    const directory = writeModel(
      "export const keep = <T>(value: T): T => value;\nexport const cast = <T>(value: T): T => ({ value }) as T;\n",
    );
    expect(runNode(directory, "[model.keep(0), model.cast(0)]")).toBe('[0,{"value":0}]');
    const result = checkTypes(directory);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      '"cast returns an object, outside its declared return type T for T = number"\n[function |-> "cast", arguments |-> <<0>>, at |-> "model.ts:2"]',
    );
    expect(result.stdout).not.toContain("keep returns");
  });

  it.each([
    [
      "one argument",
      "export const cast = <T>(value: T): T => (value === 0 ? value : String(value)) as T;\n",
      "[model.cast(0), model.cast(1)]",
      '[0,"1"]',
      '"cast returns \\"1\\", outside its declared return type T for T = number"\n[function |-> "cast", arguments |-> <<1>>, at |-> "model.ts:1"]',
    ],
    [
      "two arguments",
      "export const join = <T>(left: T, right: T): T =>\n  (left === 0 || left === right ? left : `${left},${right}`) as T;\n",
      "[model.join(0, 1), model.join(1, 0)]",
      '[0,"1,0"]',
      '"join returns \\"1,0\\", outside its declared return type T for T = number"\n[function |-> "join", arguments |-> <<1, 0>>, at |-> "model.ts:1"]',
    ],
  ])(
    "shows the arguments and the value of the same call with %s, where an earlier call returns a value of its type",
    (_arguments, source, calls, returned, shown) => {
      const directory = writeModel(source);
      expect(runNode(directory, calls)).toBe(returned);
      const result = checkTypes(directory);
      expect(result.status).toBe(10);
      expect(result.stdout).toContain(shown);
    },
  );

  it("passes each value that a mapped type over a type parameter allows for some type", () => {
    const directory = writeModel(`type Same<T> = { [K in keyof T]: T[K] };
type Texts<T> = { [K in keyof T]: string };
type Getters<T> = { [K in keyof T as \`get\${string & K}\`]: T[K] };
interface Holder<U> { inner: Partial<U>; list: Readonly<U>[] }
type Id = string & { brand: "id" };
const patch = <T,>(value: T, change: Partial<T>): Partial<T> => change;
const keep = <T,>(value: Readonly<T>): Same<T> => value;
const hold = <T,>(value: T): Holder<T> => ({ inner: value, list: [value] });
const later = async <T,>(value: T): Promise<Partial<T>> => {
  await undefined;
  return value;
};
const cast = <T,>(value: T): unknown => value as unknown as Required<T>;
const sized = <T extends { length: number }>(value: Readonly<T>): Partial<T> => value;
const texts = <T extends { length: number }>(value: Texts<T>): Texts<T> => value;
const filled = <T extends { a?: 1 }>(value: Required<T>): Required<T> => value;
const partly = <T extends { a?: 1; b: 2 }>(value: Required<T>): Required<T> => value;
const keyed = <T extends { a?: 1; b: 2 }>(value: Record<keyof T, string>): Record<keyof T, string> => value;
const omit = <T extends { length: number }>(value: Omit<T, "a">): Omit<T, "a"> => value;
const only = <T extends { length: number; at: unknown }>(value: Pick<T, "length">): Pick<T, "length"> => value;
const some = <T, K extends keyof T>(value: Pick<T, K>): Pick<T, K> => value;
const named = <K extends string>(value: Record<K, number>): Record<K, number> => value;
const list = <T extends string[]>(value: Partial<T>): Partial<T> => value;
const shorter = <T extends [1?]>(value: Required<T>): Required<T> => value;
const either = <T extends 1 | { a: 1 }>(value: Readonly<T>): Readonly<T> => value;
const object = <T extends object>(value: Partial<T>): Partial<T> => value;
const joined = <T, U>(value: Partial<T & U>): Partial<T & U> => value;
const inside = <T extends { a: 1 | 2 }>(value: Partial<T>): Readonly<Partial<T>> => value;
const branded = <T extends Id>(value: T): Readonly<T> => value;
const getters = <T extends { a: 1 | 2 }>(value: Getters<T>): Getters<T> => value;
export const read = async () => [
  patch<number>(1, 2), patch<string>("a", "b"), patch({ a: 1, b: 2 }, { a: 3 }), patch([1], [undefined]), patch<1 | { a: 1 }>(1, {}),
  keep(1), keep("a"), keep([1]), keep({ a: 1 }), keep<null>(null), keep<undefined>(undefined),
  hold(1), hold({ a: 1 }), hold([1]), await later(1), await later("a"), await later([1]), await later({ a: 1 }),
  cast(1), cast([1]), cast({ a: 1 }), sized("abc"), sized([1, 2]), sized({ length: 1 }),
  texts<string>("abc"), texts<number[]>(["a"]), texts<{ length: 1 }>({ length: "x" }),
  filled<{}>({}), filled<{}>(5), filled({ a: 1 }), partly<{ b: 2 }>({ b: 2 }), partly<{ a?: 1; b: 2; c?: 3 }>({ a: 1, b: 2, c: 3 }),
  keyed<{ b: 2 }>({ b: "x" }), omit<string>("abc"), omit<number[]>([1]), only<string>("abc"), only<number[]>([1]),
  some<{ a: 1; b: 2 }, "a">({ a: 1 }), named<"a">({ a: 1 }), named<"length">("abc"), list<string[]>(["a", undefined]), list<["a", "b"]>(["a"]),
  shorter<[]>([]), shorter<[1?]>([1]), either<1>(1), either<{ a: 1 }>({ a: 1 }), object({}), object<{ a: 1 }>({}),
  joined<{ a: 1 }, { b: 1 }>({ a: 1 }), joined<number, number>(1), inside<{ a: 1 }>({ a: 1 }), inside<{ a: 1 }>({}), branded("x" as Id),
  getters<{ a: 1; b: 2 }>({ geta: 1, getb: 2 }),
].length;
`);
    expect(runNode(directory, "await model.read()")).toBe("54");
    const result = checkTypes(directory);
    expect(result.stdout).not.toContain("outside");
    expect(result.status).toBe(0);
  });

  it.each([
    {
      name: "an argument that lacks a field",
      source:
        "const take = <T extends User>(user: Required<T>) => user.id;\nexport const read = () => take({ id: 1 } as any);",
      text: "take is called with [id |-> 1] whose name is undefined, outside the type Required<T> of its parameter user",
    },
    {
      name: "an argument with a mistyped element",
      source:
        "const take = <T extends string[]>(names: Partial<T>) => names.length;\nexport const read = () => take([1] as any);",
      text: "take is called with <<1>> whose [0] is 1, outside the type Partial<T> of its parameter names",
    },
    {
      name: "a return that lacks a field inside an object",
      source:
        'const wrap = <T extends User>(user: T): { user: Readonly<T> } => ({ user: { id: 1 } as any });\nexport const read = () => wrap({ id: 1, name: "a" }).user.id;',
      text: "wrap returns [user |-> [id |-> 1]] whose user.name is undefined, outside its return type { user: Readonly<T> }",
    },
    {
      name: "a promise that settles to a mistyped field",
      source:
        'const load = async <T extends User>(user: T): Promise<Partial<T>> => {\n  await undefined;\n  return { id: "1" } as any;\n};\nexport const read = async () => (await load({ id: 1, name: "a" })) && 1;',
      text: 'whose id is \\"1\\", outside its return type Promise<Partial<T>>',
    },
    {
      name: "a cast of a value that lacks a field",
      source:
        'const cast = <T extends User>(value: unknown) => value as Omit<T, "name">;\nexport const read = () => cast({ name: "a" }) && 1;',
      text: 'whose id is undefined is cast to Omit<T, \\"name\\">, a type that it is outside',
    },
  ])("fails on $name in a mapped type over a type parameter", (example) => {
    const directory = writeModel(`${USER}${example.source}\n`);
    expect(runNode(directory, "await model.read()")).toBe("1");
    const result = checkTypes(directory);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(example.text);
  });

  it("passes a primitive that an object type with a type parameter allows for some type", () => {
    const directory = writeModel(`interface Sized<T> { readonly length: T }
${["Second", "Third", "Fourth", "Fifth", "First"]
  .map(
    (next, index, names) => `interface ${names.at(index - 1)}<T> {
  length: T;
  ${STRING_METHODS.map((name) => `${name}(): ${next}<T>;`).join(" ")}
}
`,
  )
  .join("")}interface Grown<T, U> { at(index: number): Grown<T, U[]> | undefined; toString(): T }
interface Linked<T> { valueOf(): Linked<T>; toString(): T }
type Reader<T> = { [K in "length"]: T };
type Getters<T> = { [K in keyof T as \`get\${string & K}\`]: T[K] };
const count = <T,>(items: Iterable<T>): number => [...items].length;
const last = <T,>(items: ArrayLike<T>): T => items[items.length - 1];
const size = <T,>(item: Sized<T>): T => item.length;
const wide = <T extends number | boolean>(item: Sized<T>): Sized<T> => item;
const read = <T,>(item: Reader<T>): Reader<T> => item;
const written = <T,>(item: { toString(): T }): { value: { toString(): T } } => ({ value: item });
const plain = <T,>(item: { valueOf(): T; missing?: T }): T => item.valueOf();
const linked = <T,>(item: Linked<T>): Linked<T> => item;
const part = <T extends number>(item: { length: Getters<T> }): number => 1;
const bounded = <T extends Partial<T>>(item: Sized<T>): Sized<T> => item;
const grow = <T, U>(item: Grown<T, U>): number => 1;
const words = <T,>(item: { split(separator: string): T[] }): number => 1;
const listed = <T,>(item: { split(separator: string): readonly T[] }): number => 1;
const dropped = <T,>(item: { [Symbol.iterator](): { drop(limit: number): IteratorObject<T, undefined, string> } }): number => 1;
const fluent = <T,>(item: First<T>): number => 1;
const later = async <T,>(item: Sized<T>): Promise<Sized<T>> => {
  await undefined;
  return item;
};
export const all = async () => [
  count("abc"), last("abc"), size("abc"), wide("abc"), read("abc"), written(1), written("a"), plain(true), plain(2n),
  linked(1), part("abc"), bounded("abc"), grow("abc"), words("abc"), listed("abc"), dropped("abc"), fluent("abc"), await later("abc"),
].length;
`);
    expect(runNode(directory, "await model.all()")).toBe("18");
    const result = checkTypes(directory);
    expect(result.stdout).not.toContain("outside");
    expect(result.status).toBe(0);
  });

  it.each([
    { name: "without a property of the type", type: "{ length: T; size: T }", value: '"abc"' },
    { name: "without any property of a weak type", type: "{ size?: T }", value: '"abc"' },
    { name: "whose property has another type", type: "{ length: T; at: 1 }", value: '"abc"' },
    { name: "that can't be iterated", type: "Iterable<T>", value: "1" },
    {
      name: "whose elements are outside the constraint",
      parameter: "T extends number",
      type: "Iterable<T>",
      value: '"abc"',
    },
    {
      name: "whose characters are outside the constraint",
      parameter: "T extends number",
      type: "ArrayLike<T>",
      value: '"abc"',
    },
    {
      name: "whose method returns a union outside the type",
      type: "{ at(index: number): { id: T } }",
      value: '"abc"',
    },
    { name: "that is a boolean without a property of the type", type: "{ id: T }", value: "true" },
    {
      name: "that is a boolean whose method returns another type",
      type: "{ valueOf(): T; toString(): 1 }",
      value: "true",
    },
  ])("fails on a primitive $name with a type parameter", (example) => {
    const directory = writeModel(
      `const take = <${example.parameter ?? "T"},>(item: ${example.type}): number => 1;\nexport const all = () => take(${example.value} as any);\n`,
    );
    expect(runNode(directory, "model.all()")).toBe("1");
    const result = checkTypes(directory);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain("of its parameter item");
  });

  it("refuses the primitives that TypeScript refuses for an object type", () => {
    const cases = [
      ...["{ id: number }", "Iterable<string>", "ArrayLike<string>", "{ length: number }"].flatMap(
        (type) => ["true", "false", "1", '"text"', "1n"].map((value) => [value, type]),
      ),
      ...["true", '"text"', "1"].flatMap((value) =>
        ["Loop", "Held", "{ id?: number }", "{ valueOf(): boolean }", "{}"].map((type) => [
          value,
          type,
        ]),
      ),
      ["Level.Low", "{ id: number }"],
      ["Name.First", "{ id: number }"],
      ["letter", "{ id: number }"],
      ["digit", "{ id: number }"],
      ["isSet", "{ id: number }"],
      ["Symbol.iterator", "{ id: number }"],
      ["Symbol.iterator", "{ toString(): string }"],
      ['"text"', "Iterable<Iterable<string>>"],
      ['"text"', "Iterable<Iterable<number>>"],
      ['"text"', "{ at(index: number): { id: number } | undefined }"],
      ["1", "{ toFixed(): string; toString(): number }"],
      ['"text"', "{ valueOf(): Wrong | { toLowerCase(): Back } }"],
      ['"text"', "{ valueOf(): { toUpperCase(): Back } | Wrong }"],
      [
        '"text"',
        "{ match(text: string): Matched<{ match(text: string): Matched<{ match(text: string): Matched<{ match(text: string): Matched<{ id: number }> }> }> }> }",
      ],
    ];
    const directory = writeModel(`interface Loop { next: Loop }
interface Held { valueOf(): Held }
interface Wrong { trim(): Back; at: 1 }
interface Back { trimEnd(): Wrong }
type Matched<T> = [T, ...T[]] | null;
enum Level { Low = 1 }
enum Name { First = "first" }
${cases
  .map(
    (example, index) =>
      `export const check${index} = (letter: "a" | "b", digit: 1 | 2, isSet: boolean): ${example[1]} => ${example[0]};`,
  )
  .join("\n")}
`);
    writeFileSync(
      join(directory, "tsconfig.json"),
      '{ "compilerOptions": { "strict": true, "target": "esnext" }, "include": ["model.ts"] }',
    );
    const program = ts.createProgram([join(directory, "model.ts")], {
      strict: true,
      target: ts.ScriptTarget.ESNext,
      types: [],
    });
    const lines = program
      .getSemanticDiagnostics()
      .flatMap((diagnostic) =>
        diagnostic.file === undefined || diagnostic.start === undefined
          ? []
          : [diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line - 7],
      );
    const refused = new Set(lines.map((line) => cases[line].join(" as ")));
    const result = runCli(directory, ["model.ts"]);
    const noted = new Set(
      [...result.stdout.matchAll(/^"check(\d+) returns .*outside its declared/gm)].map((match) =>
        cases[Number(match[1])].join(" as "),
      ),
    );
    expect(noted).toEqual(refused);
    expect([cases.length, refused.size]).toEqual([49, 37]);
  });

  it("names each function whose promise it doesn't check", () => {
    const directory = writeModel(
      'const load = (): Promise<number> => Promise.resolve(1);\nconst nest = (): { value: Promise<number> } => ({ value: Promise.resolve<any>("1") });\nconst list = async (): Promise<Promise<number>[]> => [Promise.resolve<any>("1")];\nconst like = (): PromiseLike<number> | string => "a";\nconst fetchAny = (): Promise<any> => Promise.resolve(1);\nconst pass = <T>(value: T): T => value;\nexport const read = async () =>\n  [await load(), await nest().value, await (await list())[0], await like(), await fetchAny(), pass(1)].length;\n',
    );
    expect(runNode(directory, "await model.read()")).toBe("6");
    const result = checkTypes(directory);
    expect(result.stdout).toContain(
      "tla-ts checks no value that a promise settles to where a function returns the promise inside another value, or returns a thenable that may not be a Promise: nest (model.ts:2), list (model.ts:3), like (model.ts:4)\n",
    );
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
    expect(runCli(directory, ["model.ts"]).stdout).not.toContain("tla-ts checks no value");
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
      {
        name: "a function that writes state and returns a promise",
        shownName: "load",
        source: `let count = 0;\n${NAMES}export const load = (key: "a" | "b"): Promise<number> => {\n  count = (count + 1) % 3;\n  return Promise.resolve(names[key]);\n};\n`,
        expression: 'typeof await model.load("b")',
        node: "undefined",
      },
      {
        name: "a method that may return a promise",
        shownName: "Store.load",
        source: `${NAMES}${CLASS}load(key: "a" | "b"): Promise<number> | number {\n    return Promise.resolve(names[key]);\n  }\n}\n`,
        expression: 'typeof await new model.Store().load("b")',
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

    it("but not a function that writes state and returns a type parameter, which the flag doesn't check", () => {
      const directory = writeModel(
        "let last: unknown = 0;\nexport const keep = <T>(value: T): T => {\n  last = value;\n  return value;\n};\nexport const read = () => last;\n",
      );
      expect(runNode(directory, "[model.keep(1), model.read()]")).toBe("[1,1]");
      for (const result of [runCli(directory, ["model.ts"]), checkTypes(directory)]) {
        expect(result.stdout).toContain("T := {0, 1, 2}");
        expect(result.stdout).not.toContain(NOTE);
        expect(result.status).toBe(0);
      }
    });

    it("a function that uses no state and returns a promise, but not where the promise may hold any value", () => {
      const directory = writeModel(
        `${NAMES}export const load = (key: "a" | "b"): Promise<number> => Promise.resolve(names[key]);\nexport const loadAny = (key: "a" | "b"): Promise<any> => Promise.resolve(names[key]);\nexport const loadNothing = (key: "b"): Promise<void> => Promise.resolve(names[key]);\nexport const loadLater = async (key: "a"): Promise<number> => names[key];\n`,
      );
      expect(runNode(directory, 'typeof await model.load("b")')).toBe('"undefined"');
      const plain = runCli(directory, ["model.ts"]);
      expect(plain.stdout).toContain(`${NOTE}load\n`);
      expect(plain.status).toBe(0);
      const checked = checkTypes(directory);
      expect(checked.stdout).toContain(
        "load returns undefined, outside its return type Promise<number>",
      );
      expect(checked.status).toBe(10);
    });

    it("lists them on one line, without the functions that need no note", () => {
      const directory = writeModel(
        `import { TLA } from "tla";\nlet count = 0;\n${NAMES}export const add = (key: "a"): number => {\n  count = (count + 1) % 3;\n  return names[key];\n};\nexport const reset = (): void => {\n  count = 0;\n};\nexport const clear = async (): Promise<void> => {\n  count = 0;\n};\nexport const next = () => {\n  count = (count + 1) % 3;\n  return count;\n};\nexport const getAny = (): any => count;\nexport const isSmall = (): boolean => count < 3;\nexport const isKept = TLA.constraint((): boolean => count < 3);\nexport const double = (value: 1 | 2): number => value * 2;\n${CLASS}read(key: "a"): number {\n    return names[key];\n  }\n}\n`,
      );
      const result = runCli(directory, ["model.ts"]);
      expect(result.stdout.split("\n").filter((line) => line.startsWith(NOTE))).toEqual([
        `${NOTE}add, Store.read`,
      ]);
      expect(result.status).toBe(0);
    });
  });
});
