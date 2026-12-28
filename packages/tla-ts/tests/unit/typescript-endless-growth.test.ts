import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { getClassMembers } from "../../src/typescript/context";
import { createProgram } from "../../src/typescript/program";
import { getEndlessGrowth, isReadOnly } from "../../src/typescript/spec/instances";

const getFirstMethod = (file: ts.SourceFile) => {
  const statement = file.statements[file.statements.length - 1];
  if (!ts.isClassDeclaration(statement)) throw new Error("The test's file doesn't end in a class");
  return getClassMembers(statement).filter((member) => ts.isMethodDeclaration(member.node))[0];
};

const getGrowth = (members: string, header = "export class Model") => {
  const file = ts.createSourceFile(
    "model.ts",
    `${header} { ${members} }`,
    ts.ScriptTarget.ESNext,
    true,
  );
  const node = getFirstMethod(file).node;
  if (!ts.isMethodDeclaration(node)) throw new Error("The test's class starts with no method");
  return getEndlessGrowth(node);
};

describe("getEndlessGrowth", () => {
  it.each([
    ["count = 0; next() { this.count++; }", "makes count larger at each call"],
    ["#id = 0; next() { return this.#id++; }", "makes #id larger at each call"],
    ["left = -1; next() { this.left -= 2; }", "makes left smaller at each call"],
    ["left = 0; next() { this.left += -2; }", "makes left smaller at each call"],
    [
      'items: string[] = []; add(item: string) { return this.items.push(item, "end"); }',
      "makes items longer at each call",
    ],
    [
      "count = 0; next() { this.count++; } reset() { this.count = 0; }",
      "makes count larger at each call",
    ],
    [
      "count = 0; size: number; constructor(size: number) { this.size = size; } next() { this.count++; }",
      "makes count larger at each call",
    ],
  ])("proves %s", (members, growth) => {
    expect(getGrowth(members)).toBe(growth);
  });

  it.each([
    ["a condition", "count = 0; next() { if (this.count < 3) this.count++; }"],
    ["a wrap after the count", "count = 0; next() { this.count++; this.count %= 3; }"],
    ["a count back", "count = 0; next() { this.count++; this.count--; }"],
    ["a count of 0", "count = 0; next() { this.count += 0; }"],
    ["a call before the count", "count = 0; next() { this.check(); this.count++; } check() {}"],
    [
      "a pushed value that a call makes",
      "items: string[] = []; next() { this.items.push(String(1)); }",
    ],
    ["a push of nothing", "items: string[] = []; next() { this.items.push(); }"],
    [
      "a spread that may be empty",
      "items: string[] = []; next(all: string[]) { this.items.push(...all); }",
    ],
    ["an async method", "count = 0; async next() { this.count++; }"],
    ["a start that isn't a number the source shows", "count = Number(1); next() { this.count++; }"],
    [
      "a field that isn't the class's own array",
      "items = getItems(); next() { this.items.push(1); }",
    ],
    [
      "a setter",
      "#count = 0; set count(value: number) {} get count() { return 0; } next() { this.count++; }",
    ],
    [
      "a push onto a field that may hold no array",
      "count = 0; items = getItems(); next() { this.count++; this.items.push(1); }",
    ],
    ["a static field", "static count = 0; next() { this.count++; }"],
    [
      "a constructor that writes the field",
      "count = 0; constructor() { this.count = NaN; } next() { this.count++; }",
    ],
    [
      "a constructor that replaces the method",
      "count = 0; constructor() { this.next = () => {}; } next() { this.count++; }",
    ],
    [
      "a constructor that passes the instance on",
      "count = 0; constructor() { Object.freeze(this); } next() { this.count++; }",
    ],
    [
      "a constructor that leaves a timer",
      "count = 0; constructor() { setInterval(() => { this.count = 0; }, 1); } next() { this.count++; }",
    ],
    [
      "a field that holds a function of the instance",
      "count = 0; clear = () => { this.count = 0; }; next() { this.count++; }",
    ],
  ])("doesn't prove %s", (_title, members) => {
    expect(getGrowth(members)).toBeUndefined();
  });

  it("doesn't prove a class that another class builds", () => {
    expect(
      getGrowth("count = 0; next() { this.count++; }", "export class Model extends Base"),
    ).toBeUndefined();
  });
});

describe("isReadOnly", () => {
  const isFirstReadOnly = (members: string, before = "") => {
    const program = createProgram(`${before} export class Model { ${members} }`, "model.ts");
    return isReadOnly(getFirstMethod(program.sourceFile), program.checker);
  };

  it.each([
    "get() { return 0; }",
    "isPositive(value: number) { return value > 0; }",
    "items: string[] = []; getCount() { return this.items.length; }",
    "constructor(private name: string) {} getName() { return this.name; }",
    "left = 1; right = 2; getSum() { const sum = this.left + this.right; return sum; }",
    "#isOn = false; getLabel() { if (!this.#isOn) return 'off'; return this.#isOn ? 'on' : null; }",
    "dispose(): void {}",
  ])("proves %s", (members) => {
    expect(isFirstReadOnly(members)).toBe(true);
  });

  it.each([
    ["an assignment", "x = 0; next() { return (this.x = 1); }"],
    ["an increment", "x = 0; next() { return this.x++; }"],
    ["a decrement in front", "x = 0; next() { return --this.x; }"],
    ["a delete", "x?: number; next() { return delete this.x; }"],
    ["an array pattern", "x = 0; next() { [this.x] = [1]; return 1; }"],
    ["an object pattern", "list = [0]; next() { ({ a: this.list[0] } = { a: 1 }); return 1; }"],
    ["a Map", "map = new Map<number, number>(); next() { return this.map.set(1, 1); }"],
    ["a tagged template", "next() { return tag`a`; }", "const tag = (_text: unknown) => 1;"],
    ["a getter", "x = 0; next() { return this.count; } get count() { return this.x++; }"],
    [
      "a setter",
      "x = 0; next() { return (this.count = 1); } set count(value: number) { this.x = value; }",
    ],
    [
      "another class",
      "next() { return new Other(this); }",
      "class Other { constructor(_model: unknown) {} }",
    ],
    ["a spread", "items = [1]; next() { return [...this.items]; }"],
    ["a spread argument", "items = [1]; next() { return Math.max(...this.items); }"],
    [
      "a loop over an iterator",
      "items = [1]; next() { for (const item of this.items) return item; return 0; }",
    ],
    [
      "an array pattern in a constant",
      "items = [1]; next() { const [item] = this.items; return item; }",
    ],
    ["an await", "async next() { return await 1; }"],
    ["a yield", "*next() { yield 1; }"],
    ["a module variable", "next() { return (total += 1); }", "let total = 0;"],
    ["a getter of a parameter's type", "next(box: { size: number }) { return box.size; }"],
    ["a sum that converts an object", "next(box: object) { return `${1}` + box; }"],
    ["a default value", "next(value = tick()) { return value; }", "const tick = () => 1;"],
    ["a using declaration", "next() { using held = this.held; return 1; } held = null;"],
    ["an update of a local variable", "next() { let sum = 0; sum += 1; return sum; }"],
  ])("doesn't prove a method with %s", (_title, members, before?: string) => {
    expect(isFirstReadOnly(members, before)).toBe(false);
  });
});
