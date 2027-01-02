import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const isProved = (parameters: string, body: string, claim: string) => {
  const source = desugar(
    `import { TLA } from "tla";
class Box { at = 0; }
let count = 0;
export const step = () => { count = 1 - count; };
export const read = (${parameters}): any => { ${body} };
TLA.contract(read, ({ args, exit }) => ${claim});
`,
    "spec.ts",
    "prove",
  );
  try {
    const compiled = compileSymbolicProofSpec({ source, fileName: "spec.ts" });
    return /\nreadContract\w*(?:\([^)]*\))? ==\n {2}TRUE\n/.test(compiled.source);
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const runCode = (code: string): unknown =>
  Function(ts.transpile(`"use strict"; ${code}`, { target: ts.ScriptTarget.ESNext }))();

const holdsInNode = (parameters: string, caller: string, body: string, claim: string) => {
  const built = { map: Array.prototype.map, max: Math.max };
  try {
    return runCode(`class Box { at = 0; }
const read = (${parameters}): any => { ${body} };
const args = ${caller};
let exit;
try { exit = { ok: true, value: read(...args) }; } catch (error) { exit = { ok: false, error }; }
return (${claim}) === true;`);
  } finally {
    Array.prototype.map = built.map;
    Math.max = built.max;
  }
};

const WITH_AT = "held: { at: number }";
const TO_FIXED = "held: { toFixed(digits?: number): string }";
const COUNTS = "held: { [key: string]: number }";
const ITEMS = "held: { readonly length: number; at: number }";
const createTrap = (code: string, trap = "getPrototypeOf") =>
  `[new Proxy({ at: 1 }, { ${trap}() { ${code} return null; } })]`;

describe("contracts on an argument whose type names no kind of object", () => {
  it.each([
    [
      WITH_AT,
      "[Object.assign(() => 1, { at: 1 })]",
      "return typeof held;",
      'exit.value === "object"',
    ],
    [WITH_AT, "[Object.assign([1], { at: 1 })]", "return Array.isArray(held);", "!exit.value"],
    [WITH_AT, "[Object.assign(() => 1, { at: 1 })]", "return (held as any)();", "!exit.ok"],
    [
      WITH_AT,
      "[Object.assign(Object.create(null), { at: 1 })]",
      "return (held as any).toString;",
      "exit.value !== undefined",
    ],
    [
      WITH_AT,
      "[Object.assign([1, 2], { at: 1 })]",
      "return [0].concat(held as never).length;",
      "exit.value === 2",
    ],
    [
      WITH_AT,
      "[Object.assign([1, 2], { at: 1 })]",
      "return [[0], held].flat().length;",
      "exit.value === 2",
    ],
    [
      ITEMS,
      "[Object.assign([1, 2], { at: 1 })]",
      "const old = held.length; (held as any)[old] = 1; return held.length === old;",
      "!exit.ok || exit.value",
    ],
    ["held: { length: number }", '["a"]', "return typeof held;", 'exit.value !== "string"'],
    ["held: { length: number }", '[""]', "return held ? 1 : 2;", "exit.value === 1"],
    [TO_FIXED, "[NaN]", "return held === held;", "exit.value === true"],
    ["held: { length: number }", '["a"]', 'return "length" in held;', "exit.ok"],
    ["held: { length?: number }", "[[1]]", "return delete held.length;", "exit.ok"],
    [TO_FIXED, "[3]", "return new Array(held as any).length;", "exit.value === 1"],
    [TO_FIXED, "[-1]", "return Array(held as any);", "exit.ok"],
    [TO_FIXED, "[3]", "return Number.isInteger(held);", "exit.value === false"],
    [TO_FIXED, "[3]", "return Object.isFrozen(held);", "exit.value === false"],
    [TO_FIXED, "[3]", "return Object.isExtensible(held);", "exit.value === true"],
    [
      WITH_AT,
      "[new Proxy({ at: 1 }, { getOwnPropertyDescriptor() { throw new Error(); } })]",
      'return Object.hasOwn(held, "zz");',
      "exit.ok",
    ],
    [
      "left: { length: number }, right: number[]",
      "((list) => [list, list])([1, 2])",
      "right.push(1); return left.length === right.length - 1;",
      "!exit.ok || exit.value || args[1].length !== 3",
    ],
  ])("with %s don't prove what %s breaks", (parameters, caller, body, claim) => {
    expect(holdsInNode(parameters, caller, body, claim)).toBe(false);
    expect(isProved(parameters, body, claim)).toBe(false);
  });

  it.each([
    [
      WITH_AT,
      "return typeof held;",
      'exit.ok && (exit.value === "object" || exit.value === "function")',
    ],
    [WITH_AT, "return held ? 1 : 2;", "exit.ok && exit.value === 1"],
    [WITH_AT, 'return Object.hasOwn(held, "at");', "exit.ok && exit.value === true"],
    [
      "held: { length: number }",
      "return Array.isArray(held) ? held.length >= 0 : true;",
      "exit.ok && exit.value === true",
    ],
    [WITH_AT, "return held === held;", "exit.ok && exit.value === true"],
    [WITH_AT, "return [[0], [1], held].flat()[1];", "!exit.ok || exit.value === 1"],
    [COUNTS, "return typeof held;", 'exit.ok && exit.value === "object"'],
    [COUNTS, "return Array.isArray(held);", "exit.ok && !exit.value"],
    ["held: Box", "return typeof held;", 'exit.ok && exit.value === "object"'],
    ["held: Box", "return Array.isArray(held);", "exit.ok && !exit.value"],
    ["held: number[] & { at: number }", "return Array.isArray(held);", "exit.ok && exit.value"],
  ])("with %s prove what holds for every caller: %s", (parameters, body, claim) => {
    expect(isProved(parameters, body, claim)).toBe(true);
  });
});

describe("contracts on code that a Proxy of the caller runs", () => {
  it.each([
    ["held instanceof Map;", createTrap("Math.max = () => 7;")],
    ["Object.getPrototypeOf(held);", createTrap("Math.max = () => 7;")],
    ["Object.isFrozen(held);", createTrap("Math.max = () => 7;", "isExtensible")],
    ["Object.freeze(held);", createTrap("Math.max = () => 7;", "preventExtensions")],
    ["Object.setPrototypeOf(held, null);", createTrap("Math.max = () => 7;", "setPrototypeOf")],
  ])("forget a built-in after %s", (code, caller) => {
    const body = `try { ${code} } catch {} return Math.max(1, 2);`;
    expect(holdsInNode(WITH_AT, caller, body, "exit.value === 2")).toBe(false);
    expect(isProved(WITH_AT, body, "!exit.ok || exit.value === 2")).toBe(false);
    const own = `const mine = { at: 2 }; try { ${code} } catch {} return mine.at;`;
    expect(isProved(WITH_AT, own, "!exit.ok || exit.value === 2")).toBe(true);
  });

  it("know that only an object runs code in an instanceof test", () => {
    const body = "if (held instanceof Map) return [1].map((one) => one).length; return 0;";
    const isText = 'typeof args[0] !== "string" || (exit.ok && exit.value === 0)';
    expect(isProved("held: unknown", body, isText)).toBe(true);
    const caller = createTrap('throw new Error("trap");');
    expect(holdsInNode("held: unknown", caller, body, "exit.ok")).toBe(false);
    expect(isProved("held: unknown", body, "exit.ok")).toBe(false);
  });
});

describe("contracts on a field that the call replaced", () => {
  const PARAMETERS =
    "left: { in: { x?: number } }, right: { in: { x: number } }, other: { x?: number }";

  it("don't take the type of another argument for the new value", () => {
    const body =
      "left.in = other; return (left as unknown) === right ? right.in.x !== undefined : true;";
    const caller = "((one) => [one, one, {}])({ in: { x: 1 } })";
    expect(holdsInNode(PARAMETERS, caller, body, "exit.value === true")).toBe(false);
    expect(isProved(PARAMETERS, body, "exit.ok && exit.value === true")).toBe(false);
  });

  it("take it for the value that the caller passed", () => {
    const body = 'return (left as unknown) === right ? "x" in left.in : true;';
    expect(isProved(PARAMETERS, body, "exit.ok && exit.value === true")).toBe(true);
  });
});

describe("contracts on a list that is also the pair of another argument", () => {
  const LIST = "left: { item: number[] }, right: { item: [number, number?] }";
  const PAIR = "left: { item: number[] }, right: { item: [number, number] }";
  const MIXED = "left: { item: (string | number)[] }, right: { item: [string, number] }";
  const SHARED = "((one) => [one, one])({ item: [1, 2] })";
  const IS_SAME = "(left as unknown) === right";

  it.each([
    [LIST, `right.item[0] = 7; return ${IS_SAME} ? left.item.length <= 2 : true;`],
    [LIST, "right.item[0] = 7; return right.item[0] === 7;"],
    [
      LIST,
      "const old = left.item.length; right.item[1] = 7; const now = left.item.length; return now === old || now === 2;",
    ],
    [PAIR, `right.item[1] = 7; return ${IS_SAME} ? left.item[1] === 7 : true;`],
    [PAIR, "const old = left.item.length; right.item[0] = 7; return left.item.length === old;"],
    [PAIR, `left.item.push(3); return ${IS_SAME} ? right.item.length === 3 : true;`],
    [
      PAIR,
      "right.item[0] = 1; right.item[1] = 2; return right.item.reduce((sum, one) => sum + one, 0) === 3;",
    ],
    [
      MIXED,
      `const kind = typeof left.item[0]; right.item[1] = 1; return ${IS_SAME} ? kind === "string" : true;`,
    ],
  ])("know its length and its elements: %s, %s", (parameters, body) => {
    expect(isProved(parameters, body, "exit.ok && exit.value === true")).toBe(true);
  });

  it.each([
    [LIST, `right.item[0] = 7; return ${IS_SAME} ? left.item.length === 1 : true;`],
    [PAIR, "right.item[1] = 7; return left.item[1] !== 7;"],
    [PAIR, "const old = left.item[1]; right.item[1] = 7; return left.item[1] === old;"],
    [PAIR, "left.item.push(3); return right.item.length === 2;"],
  ])("know that a write changes both: %s, %s", (parameters, body) => {
    expect(holdsInNode(parameters, SHARED, body, "exit.value === true")).toBe(false);
    expect(isProved(parameters, body, "exit.ok && exit.value === true")).toBe(false);
  });
});
