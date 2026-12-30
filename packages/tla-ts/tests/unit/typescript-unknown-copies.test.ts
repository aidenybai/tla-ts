import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const PROVED = /\nputContract ==\n {2}TRUE\n/;
const VALUES: unknown[] = [
  undefined,
  null,
  3,
  "ab",
  [7],
  {},
  { a: 5 },
  { a: undefined },
  { b: 1, valueOf: 2 },
];

const isProved = (body: string, claim: string) => {
  const source = desugar(
    `import { TLA } from "tla";
let count = 0;
export const step = () => {
  count = 1 - count;
};
export const put = (note: any, size: number) => {
  ${body}
};
TLA.contract(put, ({ args, exit }) => exit.ok && ${claim});
`,
    "spec.ts",
    "prove",
  );
  return PROVED.test(compileSymbolicProofSpec({ source, fileName: "spec.ts" }).source);
};

const holdsInNode = (body: string, claim: string) => {
  const put = Function("note", "size", body);
  const isTrue = Function("exit", `return ${claim};`);
  return VALUES.every((note) => isTrue({ ok: true, value: put(note, 1) }));
};

describe("a copy of a value whose type says nothing about it", () => {
  it.each([
    ["return { a: 1, ...note }.a;", "exit.value === 1"],
    ["return { a: 1, ...note }.a;", "exit.value !== undefined"],
    ["return { ...note }.a;", "exit.value === undefined"],
    ["return { ...{ a: 1, ...note } }.a;", "exit.value === 1"],
    ["return { a: size / 2, ...note }.a === { a: size / 4, ...note }.a;", "exit.value"],
    ['return { a: Symbol("s"), ...note }.a === { a: Symbol("s"), ...note }.a;', "exit.value"],
    ["return Object.assign({ a: 1 }, { ...note }).a;", "exit.value === 1"],
    ["const { a, ...rest } = { ...note, a: 1 }; return rest.b;", "exit.value === undefined"],
    ["const { a = 3 } = { ...note }; return a;", "exit.value === 3"],
    ["return { ...note }.valueOf === Object.prototype.valueOf;", "exit.value"],
    [
      "const copy = { ...note }; const old = copy.a; delete copy.a; return copy.a === old;",
      "exit.value",
    ],
    ["const copy = { ...note }; delete copy.b; return copy.a;", "exit.value === undefined"],
    ["return Object.create({ ...note }).a === undefined || 1;", "exit.value === true"],
  ])("doesn't prove what a key of the value may break: %s with %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(isProved(body, claim)).toBe(false);
  });

  it("refuses to copy it over a setter, which would run", () => {
    const body = `let written = 0;
  class Box { set b(value: number) { written = 1; } }
  Object.assign(new Box(), { ...note });
  return written;`;
    expect(() => isProved(body, "exit.value === 0")).toThrow(
      "tla-ts can't prove a copy of the keys of note over a setter",
    );
  });

  it.each([
    ["return Object.keys({ ...note }).length;", "exit.value === 0"],
    ["return Object.entries({ ...note }).length;", "exit.value === 0"],
    ['return JSON.stringify({ ...note }) === "{}";', "exit.value"],
    ["let total = 0; for (const key in { ...note }) total++; return total;", "exit.value === 0"],
  ])("refuses to list its keys: %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(() => isProved(body, claim)).toThrow("tla-ts can't prove the keys of a copy of note");
  });

  it.each([
    ['return "a" in { ...note };', "!exit.value"],
    ['return Object.hasOwn({ ...note }, "a");', "!exit.value"],
    ["return new Proxy({ ...note }, {}).a;", "exit.value === undefined"],
    ['const copy = { ...note }; copy.a; return "a" in copy;', "exit.value"],
  ])("doesn't guess whether it has a key: %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(() => isProved(body, claim)).toThrow("whether a copy of note has the key a");
  });

  it.each([
    ["return { ...note, a: 1 }.a;", "exit.value === 1"],
    ["return { ...{ ...note, a: 1 } }.a;", "exit.value === 1"],
    ['return "a" in { ...note, a: 1 };', "exit.value"],
    ["return Object.assign({}, { ...note }, { a: 1 }).a;", "exit.value === 1"],
    ["const { a, ...rest } = { ...note, a: 1 }; return rest.a;", "exit.value === undefined"],
    ["const copy = { ...note }; copy.a = 1; return copy;", "exit.value.a === 1"],
    ['const copy = { ...note }; delete copy.a; return "a" in copy;', "!exit.value"],
    ["const copy = { ...note }; return copy.a === copy.a;", "exit.value"],
    ["return Object.freeze({ ...note, a: 1 }).a;", "exit.value === 1"],
  ])("still proves what holds for every value: %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(true);
    expect(isProved(body, claim)).toBe(true);
  });

  it("compares two copies of the same value key by key", () => {
    expect(isProved("return { ...note, a: 1 };", "TLA.eq(exit.value, { ...args[0], a: 1 })")).toBe(
      true,
    );
    expect(() => isProved("return { a: 1, ...note };", "TLA.eq(exit.value, { a: 1 })")).toThrow(
      "TLA.eq of a copy of a value whose type says nothing about it",
    );
  });
});
