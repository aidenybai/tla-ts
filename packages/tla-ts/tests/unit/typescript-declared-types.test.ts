import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const PARSED = `interface Point {
  x: number;
  y: number;
}

const parse = (text: string): Point => JSON.parse(text) as Point;

export const sum = (flag: boolean): number => {
  const point = parse(flag ? 'FIRST' : '{"x": 1, "y": 2}');
  return point.x + point.y;
};
`;

const DOUBLED = `const twice = (value: number): number => value * 2;

export const doubled = (flag: boolean): number => twice((flag ? ARGUMENT : 1) as unknown as number);
`;

const CREATED = `interface Box {
  base: number;
  size: number;
}

const Proto = { kind: "box" };

const make = (base: number): Box => {
  const self: Box = Object.create(Proto);
  self.base = base;
  SIZE
  return self;
};

export const made = (flag: boolean) => {
  const box = make(flag ? 1 : 2);
  return box.base + box.size;
};
`;

const KEYED = `interface Key<Shape> {
  readonly Service: Shape;
  readonly key: string;
}

const makeRecord = (key: string) => ({ key });
const makeKey: <Shape>(key: string) => Key<Shape> = makeRecord as any;
const Clock: Key<number> = makeKey<number>("clock");

export const named = (flag: boolean) => (flag ? Clock.key : READ);
`;

const writeModel = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), source);
  return directory;
};

const runModel = (directory: string, call: string) => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const model = await import(${JSON.stringify(pathToFileURL(join(directory, "model.ts")).href)}); console.log(JSON.stringify(${call}));`,
    ],
    { cwd: directory, encoding: "utf8" },
  );
  expect(result.status).toBe(0);
  return result.stdout.trim();
};

describe("checking that declared types hold", () => {
  it("stops where a function returns a value that isn't its declared type", () => {
    const directory = writeModel(PARSED.replace("FIRST", '{"x": 1}'));
    expect(runModel(directory, "[model.sum(true), model.sum(false)]")).toBe("[null,3]");
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"parse's return value isn't Point: parse().y is undefined, not number (model.ts:6:40)"`,
    );
  });

  it("finds no error where every returned value has its declared type", () => {
    const directory = writeModel(PARSED.replace("FIRST", '{"x": 1, "y": 2}'));
    expect(runModel(directory, "[model.sum(true), model.sum(false)]")).toBe("[3,3]");
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No error has been found");
  });

  it("stops where a call passes a value that isn't its parameter's declared type", () => {
    const directory = writeModel(DOUBLED.replace("ARGUMENT", '"1"'));
    expect(runModel(directory, "[model.doubled(true), model.doubled(false)]")).toBe("[2,2]");
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"twice's parameter value isn't number: value is a string, not number (model.ts:1:16)"`,
    );
  });

  it("finds no error where every argument has its parameter's declared type", () => {
    const directory = writeModel(DOUBLED.replace("ARGUMENT", "2"));
    expect(runModel(directory, "[model.doubled(true), model.doubled(false)]")).toBe("[4,2]");
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No error has been found");
  });

  it("stops where a typed binding takes a value that isn't its declared type", () => {
    const directory = writeModel(
      PARSED.replace("FIRST", '{"x": 1}')
        .replace("(text: string): Point =>", "(text: string) =>")
        .replace("const point = parse(", "const point: Point = parse("),
    );
    expect(runModel(directory, "[model.sum(true), model.sum(false)]")).toBe("[null,3]");
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"point isn't Point: point.y is undefined, not number (model.ts:9:9)"`,
    );
  });

  it("finds no error where a typed binding takes an any and is built on the following lines", () => {
    const directory = writeModel(CREATED.replace("SIZE", "self.size = 1;"));
    expect(runModel(directory, "[model.made(true), model.made(false)]")).toBe("[2,3]");
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it("stops where a value built from an any is returned before it has its declared type", () => {
    const directory = writeModel(CREATED.replace("SIZE", ""));
    expect(runModel(directory, "[model.made(true), model.made(false)]")).toBe("[null,null]");
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"make's return value isn't Box: make().size is undefined, not number (model.ts:12:3)"`,
    );
  });

  it("finds no error where a value lacks a member that only its type mentions", () => {
    const directory = writeModel(KEYED.replace("READ", '"none"'));
    expect(runModel(directory, "[model.named(true), model.named(false)]")).toBe('["clock","none"]');
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it("stops where a value lacks a member of its declared type that the program reads", () => {
    const directory = writeModel(KEYED.replace("READ", "String(Clock.Service)"));
    expect(runModel(directory, "[model.named(true), model.named(false)]")).toBe(
      '["clock","undefined"]',
    );
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"Clock isn't Key<number>: Clock.Service is undefined, not number (model.ts:8:7)"`,
    );
  });

  it.each([
    [
      "an object that a typed binding builds in place",
      `interface Point { x: number; y: number }
const build = (x: number): Point => { const point: Point = {} as Point; point.x = x; point.y = x; return point; };
export const built = (flag: boolean) => build(flag ? 1 : 2).y;
`,
    ],
    [
      "a branded string",
      `type Id = string & { readonly brand: "Id" };
const show = (id: Id): string => id;
export const shown = (flag: boolean) => show((flag ? "a" : "b") as Id);
`,
    ],
    [
      "a cyclic object of a recursive type",
      `interface Item { value: number; next: Item | undefined }
const loop = (value: number): Item => { const item: Item = { value, next: undefined }; item.next = item; return item; };
export const looped = (flag: boolean) => loop(flag ? 1 : 2).value;
`,
    ],
    [
      "a class instance whose methods its prototype holds",
      `class Counter { count = 0; increment(): number { return ++this.count; } }
const make = (start: number): Counter => { const counter = new Counter(); counter.count = start; return counter; };
export const counted = (flag: boolean) => make(flag ? 1 : 2).increment();
`,
    ],
  ])("finds no error for %s", (_name, source) => {
    const result = runCli(writeModel(source), ["model.ts"]);
    expect(result.stdout).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it("names the path to the value inside a nested object that breaks its type", () => {
    const directory = writeModel(`interface Item { value: number; next: Item | undefined }
const loop = (value: number): Item => ({ value, next: { value: String(value), next: undefined } as unknown as Item });
export const looped = (flag: boolean) => loop(flag ? 1 : 2).next?.value;
`);
    const result = runCli(directory, ["model.ts"]);
    expect(result.status).toBe(10);
    expect(result.stdout).toContain(
      `"loop's return value isn't Item: loop().next.value is a string, not number (model.ts:2:39)"`,
    );
  });
});
