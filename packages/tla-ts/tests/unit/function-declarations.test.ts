import { describe, expect, it } from "vite-plus/test";
import { declareFunctions } from "../../src/function-declarations";

const declare = (code: string) => declareFunctions("module.ts", code);

describe("declareFunctions", () => {
  it("declares arrow functions with blocks and expressions", () => {
    expect(
      declare("const add = (left: number, right = 1): number => {\n  return left + right;\n};\n"),
    ).toBe("function add(left: number, right = 1): number {\n  return left + right;\n}\n");
    expect(declare("export const pair = <Item>(item: Item) => ({ item });")).toBe(
      "export function pair<Item>(item: Item) { return (({ item })); }",
    );
    expect(declare("const load = async (path: string) => read(path);")).toBe(
      "async function load (path: string) { return (read(path)); }",
    );
    expect(declare("const next = item => item + 1;")).toBe(
      "function next(item) { return (item + 1); }",
    );
  });

  it("keeps comments and what isn't an arrow function of its own", () => {
    const kept = [
      "let change = () => 1;",
      "const typed: () => number = () => 1;",
      "const first = () => 1, second = () => 2;",
      "const called = (() => 1)();",
      "const size = 4;",
      "class Counter { count = 0; run() { const add = () => this.count++; add(); } }",
      "function sum() { const count = () => arguments.length; return count(); }",
    ].join("\n");
    expect(declare(kept)).toBe(kept);
    expect(declare("/** Adds. */\nexport const add = () => 1;\nadd();\n")).toBe(
      "/** Adds. */\nexport function add() { return (1); }\nadd();\n",
    );
  });

  it("declares functions inside of others", () => {
    const code = [
      "const count = (limit: number) => {",
      "  const double = (value: number) => value * 2;",
      "  return [1, 2].map((item) => {",
      "    const add = () => double(item) + limit;",
      "    return add();",
      "  });",
      "};",
    ].join("\n");
    expect(declare(code)).toBe(
      [
        "function count(limit: number) {",
        "  function double(value: number) { return (value * 2); }",
        "  return [1, 2].map((item) => {",
        "    function add() { return (double(item) + limit); }",
        "    return add();",
        "  });",
        "}",
      ].join("\n"),
    );
  });
});
