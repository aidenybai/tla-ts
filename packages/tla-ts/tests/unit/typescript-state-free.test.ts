import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const GROW = `let count = 0;
export const grow = () => {
  if (count < 2) count += 1;
};
`;
const CHECK = "export const check = (size: 0 | 1) => [size, 1].toSorted().join();\n";
const FAULT = "(undefined as unknown as { size: number }).size";

const growWith = (change: string) => `let count = 0;
export const grow = () => {
  if (count < 2) {
    count += 1;
    ${change}
  }
};
`;

const getRepeated = (program: string) => {
  const framed = frameModel(program, "/model.ts");
  return framed.kind === "framed" ? [...framed.repeated] : undefined;
};

const CHANGES = [
  ["a write to a built-in", "(Math as any).max = undefined;"],
  ["a delete from a built-in", "delete (Math as any).max;"],
  ["a pattern that writes a built-in", "[(Math as any).max] = [undefined];"],
  ["a loop that writes a built-in", "for ((Math as any).max of [undefined]);"],
  ["a write to a global function", "(parseInt as any) = undefined;"],
  ["a field of a global function", "(parseInt as any).seen = 1;"],
  ["a prototype", "(Array.prototype as any).at = undefined;"],
  ["a prototype that a call finds", "(Object.getPrototypeOf([]) as any).at = undefined;"],
  ["a prototype that a computed key finds", '([] as any)[["__pro", "to__"].join("")].at = 1;'],
  [
    "a prototype that a pattern finds",
    'const { [["__pro", "to__"].join("")]: found } = [] as any;',
  ],
  ["Reflect", "Reflect.set(Math, 'max', undefined);"],
  ["globalThis", "(globalThis as any).seen = 1;"],
  ["eval", 'eval("count");'],
  ["the Function constructor", 'Function("Math.max = 1")();'],
  ["the constructor of a value", "([] as any).constructor.from = undefined;"],
  ["a built-in that a call gets", "Object.assign(Math, { max: undefined });"],
  ["a built-in that a variable holds", "const held: any = Math;"],
  ["a method of a value that a variable holds", "const held = [1].at;"],
  ["a method of a value that a pattern takes", "const { at } = [1];"],
  ["a write to a value of unknown type", "const held: any = {};\n    held.size = 1;"],
  ["import.meta", "(import.meta as any).seen = 1;"],
  ["an import that a call makes", 'void import("node:vm");'],
] as const;

const CHECKS = [
  ["a variable", "(size: 0 | 1) => [size, count].join()"],
  [
    "an object of the file",
    "(size: 0 | 1) => [size, held.size].join()",
    "const held = { size: 0 };\n",
  ],
  [
    "a field of a function",
    "(size: 0 | 1) => [read(size)].join()",
    "function read(size: number): number {\n  return (read as unknown as { seen: number }).seen + size;\n}\n",
  ],
  [
    "a function that is written again",
    "(size: 0 | 1) => [read(size)].join()",
    "function read(size: number) {\n  return size;\n}\n(read as any) = undefined;\n",
  ],
  [
    "a function that another call returns",
    "(size: 0 | 1) => [read(size)].join()",
    "const make = () => {\n  let hidden = 0;\n  return (size: number) => (hidden += size);\n};\nconst read = make();\n",
  ],
  [
    "a pattern with a last index",
    "(size: 0 | 1) => [size, A.test('a')].join()",
    "const A = /a/g;\n",
  ],
  ["an enum", "(size: 0 | 1) => [size, Size.Big].join()", "enum Size {\n  Big,\n}\n"],
  [
    "a static field",
    "(size: 0 | 1) => [size, new Box().size].join()",
    "class Box {\n  static seen = 0;\n  size = Box.seen;\n}\n",
  ],
  ["a value of unknown type", "(size: any) => [size.at].join()"],
  ["a random number", "(size: 0 | 1) => [size, Math.random()].join()"],
  ["the time", "(size: 0 | 1) => [size, Date.now()].join()"],
  ["the last match of a pattern", "(size: 0 | 1) => [size, RegExp.$1].join()"],
] as const;

const PURE = [
  ["built-in methods", "(size: 0 | 1) => [size, 1].toSorted((left, right) => left - right).join()"],
  ["a constant", "(size: 0 | 1) => [size, LIMIT].join()", "const LIMIT = 2;\n"],
  [
    "a function of the file",
    "(size: 0 | 1) => [twice(size)].join()",
    "function twice(size: number) {\n  return size * 2;\n}\n",
  ],
  [
    "functions that call each other",
    "(size: 0 | 1) => [isEven(size)].join()",
    "const isEven = (size: number): boolean => size === 0 || isOdd(size - 1);\nconst isOdd = (size: number): boolean => size !== 0 && isEven(size - 1);\n",
  ],
  [
    "a class of the file",
    "(size: 0 | 1) => [new Box(size).read()].join()",
    "class Box {\n  size: number;\n  constructor(size: number) {\n    this.size = size;\n  }\n  read() {\n    this.size += 1;\n    return this.size;\n  }\n}\n",
  ],
  [
    "its own objects",
    "(size: 0 | 1) => {\n  const seen = new Map([[size, 1]]);\n  seen.set(1, 2);\n  return [...seen].join();\n}",
  ],
] as const;

describe("repeats no check that can't see what a step changes", () => {
  it.each(PURE)("leaves out a check of %s", (_name, check, declarations = "") => {
    expect(getRepeated(`${GROW}${declarations}export const check = ${check};\n`)).toEqual([]);
  });

  it.each(CHECKS)("doesn't leave out a check of %s", (_name, check, declarations = "") => {
    const program = `${GROW}${declarations}export const check = ${check};\n`;
    const framed = frameModel(program, "/model.ts");
    expect(framed).toMatchObject({ kind: "framed" });
    if (framed.kind !== "framed") return;
    expect(framed.repeated.has("check") || framed.config.includes("INVARIANTS")).toBe(true);
  });

  it.each(CHANGES)("repeats a check beside a step with %s", (_name, change) => {
    expect(getRepeated(`${growWith(change)}${CHECK}`)).toEqual(["check"]);
  });

  it("repeats a check whose argument reads what a step changes", () => {
    const program = `const held = { size: 0 };
export const grow = () => {
  if (held.size < 2) held.size += 1;
};
export interface Box {
  read: () => number;
}
export const makeBox = (): Box => ({ read: () => (held.size === 2 ? ${FAULT} : 0) });
export const check = (box: Box) => box.read();
`;
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "model.ts"), program);
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
    expect(result.status).toBe(14);
  });

  it.each([
    ["a computed key", '([] as any)[["__pro", "to__"].join("")].join = undefined;'],
    ["a call", "(Object.getPrototypeOf([]) as any).join = undefined;"],
  ])("reports a throw after a step changes a prototype through %s", (_name, change) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "model.ts"), `${growWith(change)}${CHECK}`);
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain("TypeError");
    expect(result.status).toBe(14);
  });
});
