import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const isProved = (body: string) => {
  try {
    const spec = compileSymbolicProofSpec({
      source: desugar(`import { TLA } from "tla";\n${body}`, "spec.ts", "prove"),
      fileName: "/spec.ts",
    });
    const definitions = [
      ...spec.source.matchAll(/\n(?:\w+Contract|isSame)[^\n]* ==\n([\s\S]*?)\n\n/g),
    ].map((found) => found[1]);
    return definitions.length > 0 && definitions.every((text) => text.trim() === "TRUE");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const LABELED = "{ (): number; label: number }";
const OPTIONAL = "{ (): number; label?: number }";
const MADE = "{ new (): object; label: number }";
const PLAIN = "{ label?: number }";

const createClaim = (given: string, body: string, claim: string) => `
export const put = (${given}): any => { ${body} };
TLA.contract(put, ({ args, exit, pre }) => !exit.ok || ${claim});
`;

describe("the proof of a field that a function argument declares", () => {
  it.each([
    [`left: ${LABELED}`, "left.label = 2; return left.label;", "exit.value === 2"],
    [`left: ${LABELED}`, "return typeof left.label;", 'exit.value === "number"'],
    [`left: ${LABELED}`, 'return Object.hasOwn(left, "label");', "exit.value === true"],
    [
      `left: ${LABELED}`,
      "left.label += 1; return left.label;",
      "exit.value === pre(() => args[0].label) + 1",
    ],
    [
      `left: ${LABELED}, right: { label: number }`,
      "return left.label;",
      "exit.value === args[0].label",
    ],
    [
      `left: ${LABELED}, right: { (): number; label: number; other: string }`,
      "left.label = 1; const text = right.other; return left.label;",
      "exit.value === 1",
    ],
    [
      `left: ${LABELED}, right: { (): number; label: number; other: string }`,
      "return typeof right.label;",
      'exit.value === "number"',
    ],
    [
      `given: { run: ${LABELED} }`,
      "given.run.label = 3; return given.run.label;",
      "exit.value === 3",
    ],
    [
      `left: ${LABELED}, right: ${LABELED}`,
      "left.label = 1; right.label = 2; return left === right || left.label === 1;",
      "exit.value === true",
    ],
    [
      `left: ${MADE}, right: ${MADE}`,
      "left.label = 1; right.label = 2; return right.label;",
      "exit.value === 2",
    ],
    [
      'left: { (): number; kind: "a"; label: number }, right: { (): number; kind: "b"; label: number }',
      "left.label = 1; right.label = 2; return left.label;",
      "exit.value === 1",
    ],
  ])("knows it: %s, %s, %s", (given, body, claim) => {
    expect(isProved(createClaim(given, body, claim))).toBe(true);
  });

  it.each([
    [`left: ${OPTIONAL}`, "return typeof left.label;", 'exit.value === "number"'],
    [`left: ${LABELED}`, "left.label = 1; left(); return left.label;", "exit.value === 1"],
    [
      `left: ${LABELED}`,
      "const old = left.label; (left as any).text; return left.label === old;",
      "exit.value === true",
    ],
    ...[
      `left: ${LABELED}, right: ${LABELED}`,
      `left: ${LABELED}, right: () => number`,
      `right: () => number, left: ${LABELED}`,
      `left: ${MADE}, right: ${MADE}`,
    ].map((given) => [
      given,
      "left.label = 1; (right as any).label = 2; return left.label;",
      "exit.value === 1",
    ]),
    [
      `given: { run: ${LABELED}; stop: ${LABELED} }`,
      "given.run.label = 3; given.stop.label = 4; return given.run.label;",
      "exit.value === 3",
    ],
    [
      `given: { run: ${LABELED}; stop: ${LABELED} }`,
      "given.run.label = 3; return 0;",
      "args[0].stop.label === pre(() => args[0].stop.label)",
    ],
    [
      `left: ${LABELED}, given: { stop: ${LABELED} }`,
      "left.label = 3; return 0;",
      "pre(() => args[1]).stop.label === args[1].stop.label",
    ],
  ])("doesn't take it for more than that: %s, %s, %s", (given, body, claim) => {
    expect(isProved(createClaim(given, body, claim))).toBe(false);
  });
});

describe("the proof of a declared field that the program deletes", () => {
  it.each([
    [`left: ${PLAIN}`, "delete left.label; left.label = 3; return left.label;", "exit.value === 3"],
    [
      `left: ${OPTIONAL}`,
      "delete left.label; left.label = 3; return left.label;",
      "exit.value === 3",
    ],
    [
      `left: ${PLAIN}`,
      'delete left.label; return Object.hasOwn(left, "label");',
      "exit.value === false",
    ],
    [
      "left: { new (): object; label?: number }",
      'delete left.label; return Object.hasOwn(left, "label");',
      "exit.value === false",
    ],
    [
      `left: ${PLAIN}, right: ${PLAIN}`,
      'left.label = 1; delete right.label; return left === right || Object.hasOwn(left, "label");',
      "exit.value === true",
    ],
  ])("knows that it's gone: %s, %s, %s", (given, body, claim) => {
    expect(isProved(createClaim(given, body, claim))).toBe(true);
  });

  it.each([
    [`left: ${PLAIN}`, "delete left.label; return left.label;", "exit.value === undefined"],
    [
      `left: ${PLAIN}, call: () => void`,
      'delete left.label; call(); return Object.hasOwn(left, "label");',
      "exit.value === false",
    ],
    [
      `left: ${PLAIN}, call: () => void`,
      "delete left.label; left.label = 3; call(); return left.label;",
      "exit.value === 3",
    ],
    [
      `left: ${PLAIN}, call: () => void`,
      'const held = left as any; held.other = 1; delete held.other; call(); return Object.hasOwn(held, "other");',
      "exit.value === false",
    ],
    [
      `left: ${PLAIN}, right: ${PLAIN}`,
      'left.label = 1; delete right.label; return Object.hasOwn(left, "label");',
      "exit.value === true",
    ],
  ])("doesn't take it for more than that: %s, %s, %s", (given, body, claim) => {
    expect(isProved(createClaim(given, body, claim))).toBe(false);
  });
});

it("says that it takes the fields of a function for plain properties", () => {
  const claim = createClaim(`left: ${LABELED}`, "left.label = 2; return 2;", "exit.value === 2");
  const spec = compileSymbolicProofSpec({
    source: desugar(`import { TLA } from "tla";\n${claim}`, "spec.ts", "prove"),
    fileName: "/spec.ts",
  });
  expect(spec.assumptions?.join("\n")).toContain("as plain properties");
});

it.each(["[Symbol.iterator](): Iterator<number>", "[Symbol.toStringTag]: string"])(
  "takes an object with %s for one that an index signature of texts may describe",
  (field) => {
    const given = "left: Item, right: { [key: string]: number }";
    const claim = createClaim(
      given,
      "right.a = 2; left.a = 1; return right.a;",
      "exit.value === 2",
    );
    expect(isProved(`interface Item { a: number; ${field} }${claim}`)).toBe(false);
  },
);

describe("the proof of two arguments whose types have keys that are symbols", () => {
  const createPair = (setup: string, left: string, right: string) => `${setup}
export const put = (left: ${left}, right: ${right}): any => { left.size = 1; right.size = 2; return left.size; };
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 1);
`;

  it.each([
    [
      "",
      '{ [Symbol.toStringTag]: "a"; size: number }',
      '{ [Symbol.toStringTag]: "b"; size: number }',
    ],
    ['const kind = Symbol("kind");', "{ [kind]: 1; size: number }", "{ [kind]: 2; size: number }"],
  ])("knows that they differ: %s %s, %s", (setup, left, right) => {
    expect(isProved(createPair(setup, left, right))).toBe(true);
  });

  it.each([
    [
      "",
      '{ [Symbol.toStringTag]: "a"; size: number }',
      "{ [Symbol.toStringTag]: string; size: number }",
    ],
    [
      'const kind = Symbol("kind"); const sort = Symbol("sort");',
      "{ [kind]: 1; size: number }",
      "{ [sort]: 2; size: number }",
    ],
    [
      "class Bag { size: number | string = 1; }",
      "Bag",
      "{ size: number | boolean; [Symbol.iterator](): Iterator<number> }",
    ],
    [
      "class Bag { size: number | string = 1; *[Symbol.iterator](): Generator<number> {} }",
      "Bag",
      "{ size: number | boolean; [Symbol.iterator](): Iterator<number> }",
    ],
  ])("asks whether they're the same: %s %s, %s", (setup, left, right) => {
    expect(isProved(createPair(setup, left, right))).toBe(false);
  });
});
