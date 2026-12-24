import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { getInstanceMethods } from "../../src/typescript/context";
import { getEndlessGrowth } from "../../src/typescript/spec/instances";

const getGrowth = (members: string, header = "export class Model") => {
  const file = ts.createSourceFile(
    "model.ts",
    `${header} { ${members} }`,
    ts.ScriptTarget.ESNext,
    true,
  );
  return getEndlessGrowth(getInstanceMethods(file, file.statements[file.statements.length - 1])[0]);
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
