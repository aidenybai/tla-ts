import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const prove = (code: string) => {
  const source = desugar(`import { TLA } from "tla";\n${code}`, "/spec.ts", "prove");
  return compileSymbolicProofSpec({ source, fileName: "/spec.ts", files: new Map() }).source;
};

const isProved = (code: string) => {
  try {
    return /\nisSmall ==\n\s+TRUE\n/.test(prove(code));
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const COUNT = "static #count = 0; static read() { return Tool.#count; }";
const RAISE = "static raise() { Tool.#count = 5; }";
const LIST = "static #list = [0, 1]; static first() { return Tool.#list[0]; }";
const QUOTED = 'static "count" = 0; static read() { return Tool["count"]; }';
const COMPUTED = 'static ["count"] = 0; static read() { return Tool["count"]; }';

const createClaim = (code: string, value = "Tool.read()") =>
  `${code}\nexport const isSmall = TLA.forall((step: 0 | 1) => ${value} + step < 2);\n`;

describe("a claim about a static field next to an export that the proof leaves out", () => {
  it.each([
    [RAISE, "Tool.read()"],
    [RAISE, "1"],
    [RAISE, "{ console.log(Tool.read()); }"],
    ["", "Tool.read()"],
  ])("with %s, proves where the export runs %s", (member, body) => {
    const code = `class Tool { ${COUNT} ${member} }\nexport const show = async () => ${body};`;
    expect(isProved(createClaim(code))).toBe(true);
  });

  it.each([
    [RAISE, "Tool.raise()"],
    [RAISE, 'Tool["raise"]()'],
    [RAISE, "Tool"],
    [RAISE, "({ Tool })"],
    [RAISE, "{ const { raise } = Tool; raise(); }"],
    [RAISE, 'Reflect.get(Tool, "raise")()'],
    [RAISE, "{ setTimeout(() => Tool.raise(), 1); }"],
    ["static raise() { Tool.#count++; }", "Tool.raise()"],
    ["static raise() { this.#count = 5; }", "Tool.raise()"],
    ["static raise() { [Tool.#count] = [5]; }", "Tool.raise()"],
    ["static raise() { for (Tool.#count of [5]) {} }", "Tool.raise()"],
    ["static get up() { Tool.#count = 5; return 1; }", "Tool.up"],
    ["static set up(next: number) { Tool.#count = next; }", "{ Tool.up = 5; }"],
    ["static #go() { Tool.#count = 5; } static run() { Tool.#go(); }", "Tool.run()"],
    ["static go = () => { Tool.#count = 5; };", "Tool.go()"],
    ['static toString() { Tool.#count = 5; return ""; }', "`${Tool}`"],
    ["constructor() { Tool.#count = 5; }", "void new Tool()"],
    ["up() { Tool.#count = 5; }", "new Tool()"],
  ])("with %s, refuses where the export runs %s", (member, body) => {
    const code = `class Tool { ${COUNT} ${member} }\nexport const show = async () => ${body};`;
    expect(isProved(createClaim(code))).toBe(false);
  });

  it.each([QUOTED, COMPUTED])("tells the classes apart for %s", (field) => {
    const createWrite = (other: string, body: string) =>
      createClaim(`class Tool { ${field} }
class Other { static ["count"] = 0; static raise() { ${body} } }
const other: typeof Other = ${other};
export const show = async () => Other.raise();`);
    expect(isProved(createWrite("Other", 'Other["count"] = 5;'))).toBe(true);
    expect(isProved(createWrite("Other", "Other.count = 5;"))).toBe(true);
    expect(isProved(createWrite("Tool as any", 'other["count"] = 5;'))).toBe(false);
    expect(isProved(createWrite("Tool as any", "other.count = 5;"))).toBe(false);
    expect(isProved(createWrite("Other", "(Tool as any).count = 5;"))).toBe(false);
    expect(isProved(createWrite("Other", "Object.assign(Tool, { count: 5 });"))).toBe(false);
  });

  it.each([
    ["static has() { return Tool.#list.includes(1); }", "Tool.has()", true],
    ["static size() { return Tool.#list.length; }", "Tool.size()", true],
    ["static all() { return Tool.#list; }", "Tool.all()", false],
    ["static put() { Tool.#list[0] = 5; }", "Tool.put()", false],
    ["static put() { const own = Tool.#list; own[0] = 5; }", "Tool.put()", false],
    ["static give(run: any) { run(Tool.#list); }", "Tool.give(1)", false],
  ])("with %s, knows a list field next to %s", (member, body, isRight) => {
    const code = `class Tool { ${LIST} ${member} }\nexport const show = async () => ${body};`;
    expect(isProved(createClaim(code, "Tool.first()"))).toBe(isRight);
  });

  it.each([
    ["static #lines = 0;", "Log.#lines += 1;", true],
    ["static #lines: number[] = [];", "Log.#lines.push(1);", true],
    ["static #lines: number[] = shared;", "Log.#lines[0] = 5;", false],
  ])("with a log that has %s and runs %s", (field, body, isRight) => {
    const code = `const shared = [0, 1];
class Log { ${field} static add() { ${body} } }
export const add = async () => Log.add();`;
    expect(isProved(createClaim(code, "shared[0]"))).toBe(isRight);
  });

  it.each([
    ["const one: Counter = Tool;", "one.count = 5;"],
    ["const one: Counter = Tool;", "one.count++;"],
    ["const one: Counter = Tool;", "({ count: one.count } = { count: 5 });"],
    ["const one: Counter = Tool;", "Object.assign(one, { count: 5 });"],
    ["let one: Counter = { count: 0 }; one = Tool;", "one.count = 5;"],
    ["const all: Counter[] = [Tool];", "all[0].count = 5;"],
    ["const held: { one: Counter } = { one: Tool };", "held.one.count = 5;"],
    ["const get = (): Counter => Tool;", "get().count = 5;"],
    ["const up = (one: Counter) => { one.count = 5; };", "up(Tool);"],
    ["class Box { one: Counter = Tool; up() { this.one.count = 5; } }", "new Box().up();"],
    ["class Sub extends Tool { }", 'const key = ["count"].join(""); (Sub as any)[key] = 5;'],
  ])("refuses a write through an alias of the class: %s %s", (setup, body) => {
    const code = `interface Counter { count: number }
class Tool { ${QUOTED} }
${setup}
export const show = async () => { ${body} };`;
    expect(isProved(createClaim(code))).toBe(false);
  });

  it.each([
    ["const one: Counter = { count: 0 };", "one.count = 5;"],
    ["const one: Counter = Tool;", "console.log(one.count);"],
    ["const one: Counter = { count: 0 };", "Object.assign(one, { count: 5 });"],
    ["class Other { static count = 0; constructor() { Other.count++; } }", "void new Other();"],
    [
      "class Base { static count = 0; } class Other extends Base { } const one = Other;",
      "Other.count = 5;",
    ],
    ["const make = () => ({ count: 0 });", "make().count = 5;"],
    ["const other = { count: 0, up() { this.count++; } };", "other.up();"],
  ])("still proves beside other objects with the same key: %s %s", (setup, body) => {
    const code = `interface Counter { count: number }
class Tool { ${QUOTED} }
${setup}
export const show = async () => { ${body} };`;
    expect(isProved(createClaim(code))).toBe(true);
  });

  it("refuses where the export changes what another export's write depends on", () => {
    const createBump = (isReading: boolean) =>
      createClaim(`class Tool { ${COUNT} ${RAISE} }
let turn = 0;
export const bump = () => { if (turn === 1) Tool.raise(); };
export const show = async () => { ${isReading ? "turn;" : "turn = 1;"} };`);
    expect(isProved(createBump(false))).toBe(false);
  });
});
