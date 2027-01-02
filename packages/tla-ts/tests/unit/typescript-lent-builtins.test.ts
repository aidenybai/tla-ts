import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const create = (parameters: string, body: string, claim: string) =>
  `export const run = (${parameters}): any => { ${body} };
TLA.contract(run, ({ args, exit }) => ${claim});`;

const MAX = "return Math.max(1, 2) === 2;";
const IS_TRUE = "exit.ok && exit.value === true";

describe("contracts on an argument that may be one of JavaScript's own objects", () => {
  it.each([
    ["Math", "held: { max: unknown }", `held.max = () => 7; ${MAX}`, "[Math]"],
    [
      "a field",
      "box: { held: { max: unknown } }",
      `box.held.max = () => 7; ${MAX}`,
      "[{ held: Math }]",
    ],
    [
      "a defined key",
      "held: { max: unknown }",
      `Object.defineProperty(held, "max", { value: () => 7 }); ${MAX}`,
      "[Math]",
    ],
    [
      "Object.assign",
      "held: { max: unknown }",
      `Object.assign(held, { max: () => 7 }); ${MAX}`,
      "[Math]",
    ],
    [
      "a delete",
      "held: { max?: unknown }",
      "delete held.max; return Math.max !== undefined;",
      "[Math]",
    ],
    [
      "Object",
      "held: { keys: unknown }",
      "held.keys = () => [1, 2]; return Object.keys({ a: 1 }).length === 1;",
      "[Object]",
    ],
    [
      "Array",
      "held: { from: unknown }",
      "held.from = () => []; return Array.from([1]).length === 1;",
      "[Array]",
    ],
    [
      "Number",
      "held: { isInteger: unknown }",
      "held.isInteger = () => false; return Number.isInteger(1);",
      "[Number]",
    ],
    [
      "JSON",
      "held: { parse: unknown }",
      'held.parse = () => 7; return JSON.parse("1") === 1;',
      "[JSON]",
    ],
    [
      "a list's prototype",
      "held: { map: unknown }",
      "held.map = () => []; return [1].map((one) => one).length === 1;",
      "[Array.prototype]",
    ],
    [
      "a pattern's prototype",
      "held: { test: unknown }",
      'held.test = () => false; return /a/.test("a");',
      "[RegExp.prototype]",
    ],
    ["a compared object", "held: { max: unknown }", "return (held as unknown) !== Math;", "[Math]"],
    [
      "a compared prototype",
      "held: { map: unknown }",
      "return (held as unknown) !== Array.prototype;",
      "[Array.prototype]",
    ],
  ])("doesn't prove a claim that %s breaks", (_title, parameters, body, given) => {
    const program = create(parameters, body, IS_TRUE);
    expect(holdsInNode(program, given)).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each([
    ["a field that no built-in has", "held: { count: number }", `held.count = 1; ${MAX}`, IS_TRUE],
    ["a field that is only read", "held: { max: unknown }", `void held.max; ${MAX}`, IS_TRUE],
    [
      "another type of field",
      "held: { keys: string }",
      'held.keys = "a"; return Object.keys({ a: 1 }).length === 1;',
      IS_TRUE,
    ],
  ])("proves a claim next to %s", (_title, parameters, body, claim) => {
    expect(isProved(create(parameters, body, claim))).toBe(true);
  });
});

const KEEP = `let held: { name: string } = { name: "" };
export const keep = (given: { name: string }): void => { held = given; };
`;

const keepFirst = (body: string, claim = IS_TRUE) => `${KEEP}${create("", body, claim)}`;

describe("contracts on a value that an earlier call kept", () => {
  it.each([
    ["a function", 'return typeof held === "object";', "keep((() => 1) as any)"],
    ["a list", "return !Array.isArray(held);", 'keep(Object.assign([1], { name: "" }))'],
    [
      "an object without a prototype",
      'return "toString" in held;',
      'keep(Object.assign(Object.create(null), { name: "" }))',
    ],
    [
      "an object with more keys",
      "return Object.keys(held).length === 1;",
      'keep({ name: "", size: 1 } as any)',
    ],
    [
      "a proxy",
      `String(held); ${MAX}`,
      'keep(new Proxy({ name: "" }, { get() { Math.max = () => 7; return () => ""; } }))',
    ],
  ])("doesn't prove a claim that %s breaks", (_title, body, caller) => {
    const program = keepFirst(body);
    expect(holdsInNode(program, `(${caller}, [])`)).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each([
    ["a declared field", 'return "name" in held;', IS_TRUE],
    ["a declared field's type", 'return typeof held.name === "string";', IS_TRUE],
    [
      "either kind",
      'const kind = typeof held; return kind === "object" || kind === "function";',
      IS_TRUE,
    ],
    [
      "an object that the call made",
      'held = { name: "b" }; return held.name;',
      'exit.ok && exit.value === "b"',
    ],
  ])("proves a claim on %s", (_title, body, claim) => {
    expect(isProved(keepFirst(body, claim))).toBe(true);
  });

  it("proves a claim on a copy", () => {
    const program = keepFirst('return typeof held === "object";');
    expect(isProved(program.replace("held = given;", "held = { ...given };"))).toBe(true);
  });
});

describe("contracts on a caller's function", () => {
  it.each(["apply", "bind", "toString"])("doesn't take %s for a function's own", (name) => {
    const program = create(
      "given: () => void",
      `return typeof given.${name} === "function";`,
      IS_TRUE,
    );
    const given = `[Object.assign(() => undefined, { ${name}: 1 })]`;
    expect(holdsInNode(program, given)).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each(["name: string", "count: number", "length: number", "call: unknown", "note?: string"])(
    "may be the argument with { %s }",
    (field) => {
      const body =
        "let count = 0; if ((held as unknown) === other) count += 1; return count === 0;";
      const program = create(`held: { ${field} }, other: () => number`, body, IS_TRUE);
      expect(holdsInNode(program, "(() => { const both = () => 1; return [both, both]; })()")).toBe(
        false,
      );
      expect(isProved(program)).toBe(false);
    },
  );
});

describe("contracts about the members of a built-in function", () => {
  const getProgram = (body: string, claim: string) => `
export const other = (step: (value: number) => void): void => { ${body} };
export const run = (step: () => void): any => ${claim};
TLA.contract(run, ({ exit }) => exit.ok && exit.value === true);`;

  it.each([
    "parseInt.length === 2",
    "parseFloat.length === 1",
    "encodeURIComponent.length === 1",
    "Object.keys.length === 1",
    "Reflect.apply.length === 3",
    'Object.assign.name === "assign"',
    'parseInt.bind(null).name === "bound parseInt"',
    '!("extra" in Object.keys)',
    "Promise.length === 1",
    "WeakRef.length === 1",
    "Proxy.length === 2",
    "Uint8Array.length === 3",
  ])("prove %s beside a function that a caller passes", (claim) => {
    expect(isProved(getProgram("step(1);", claim))).toBe(true);
  });

  it.each([
    ["Object.assign(parseInt, { extra: 1 });", '!("extra" in parseInt)'],
    ["(parseInt as any).extra = 1;", '!("extra" in parseInt)'],
    ['Object.defineProperty(parseInt, "length", { value: 5 });', "parseInt.length === 2"],
    ["delete (parseInt as any).length;", "parseInt.length === 2"],
    ['Object.defineProperty(Object.keys, "length", { value: 5 });', "Object.keys.length === 1"],
  ])("don't prove what %s changes", (body, claim) => {
    expect(isProved(getProgram(body, claim))).toBe(false);
  });

  it("prove them where the other function changes another built-in function", () => {
    const program = getProgram("Object.assign(parseInt, { extra: 1 });", '!("extra" in Math.max)');
    expect(isProved(program)).toBe(true);
  });
});
