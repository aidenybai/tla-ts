import { stripTypeScriptTypes } from "node:module";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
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
  { c: { d: 1 }, "c.d": 2 },
  JSON.parse('{"__proto__":{}}'),
  JSON.parse('{"__proto__":null}'),
  { [Symbol.for("s")]: 3 },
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
TLA.contract(put, ({ args, exit }) => !exit.ok || ${claim});
`,
    "spec.ts",
    "prove",
  );
  return PROVED.test(compileSymbolicProofSpec({ source, fileName: "spec.ts" }).source);
};

const isProvable = (body: string, claim: string) => {
  try {
    return isProved(body, claim);
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const createPut = (body: string) =>
  Function(`${stripTypeScriptTypes(`function put(note, size) { ${body} }`)}; return put;`)();

const createClaim = (claim: string) => Function("exit", `return ${claim};`);

const holdsInNode = (body: string, claim: string) => {
  const put = createPut(body);
  const isTrue = createClaim(claim);
  return VALUES.every((note) => isTrue({ ok: true, value: put(note, 1) }));
};

describe("a copy of a value whose type says nothing about it", () => {
  it("may run a getter that throws", () => {
    const body = "return { ...note };";
    const given = {
      get held() {
        throw new Error("held");
      },
    };
    expect(() => createPut(body)(given, 1)).toThrow("held");
    expect(isProved(body, "false")).toBe(false);
    expect(isProved(`try { ${body} } catch { return 1; }`, "exit.value !== 1")).toBe(false);
  });

  it.each([
    ["return { a: 1, ...note }.a;", "exit.value === 1"],
    ["return { a: 1, ...note }.a;", "exit.value !== undefined"],
    ["return { ...note }.a;", "exit.value === undefined"],
    ["return { ...{ a: 1, ...note } }.a;", "exit.value === 1"],
    ["return { a: size / 2, ...note }.a === { a: size / 4, ...note }.a;", "exit.value"],
    [
      'const one = Symbol("s"); const two = Symbol("s"); return { a: one, ...note }.a === { a: two, ...note }.a;',
      "exit.value",
    ],
    ["const { a, ...rest } = { ...note, a: 1 }; return rest.b;", "exit.value === undefined"],
    ["const { a = 3 } = { ...note }; return a;", "exit.value === 3"],
    ["const own = Object.prototype.valueOf; return { ...note }.valueOf === own;", "exit.value"],
    ['return { ...{ ...note }.c }.d === { ...note }["c.d"];', "exit.value"],
    [
      `const local = Symbol("s");
  const shared = Symbol.for("s");
  const copy: any = { [local]: 1, [shared]: 1, ...note };
  return copy[local] === copy[shared];`,
      "exit.value",
    ],
    ["const copy = { ...note }; delete copy.b; return copy.a;", "exit.value === undefined"],
    ["return Object.create({ ...note }).a === undefined || 1;", "exit.value === true"],
    ["return Object.assign({ a: 1 }, { ...note }).a;", "exit.value === 1"],
    [
      "const own = Object.prototype.toString; return Object.assign({}, { ...note }).toString === own;",
      "exit.value",
    ],
  ])("doesn't prove what a key of the value may break: %s with %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(isProved(body, claim)).toBe(false);
  });

  it.each([
    ['return { a: Symbol("s"), ...note }.a === { a: Symbol("s"), ...note }.a;', "exit.value"],
    ["return { ...note }.valueOf === Object.prototype.valueOf;", "exit.value"],
    [
      'const copy: any = { [Symbol.for("s")]: 1, ...note }; return copy[Symbol.for("s")];',
      "exit.value === 1",
    ],
    ["return Object.assign({}, { ...note }).toString;", "exit.value === Object.prototype.toString"],
    [
      "const copy = { ...note }; const old = copy.a; delete copy.a; return copy.a === old;",
      "exit.value",
    ],
  ])("doesn't prove what a getter of the value may replace: %s with %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(isProvable(body, claim)).toBe(false);
  });

  it.each([
    [
      `const target: any = Object.defineProperty({}, "a", { value: 1, writable: true });
  Object.assign(target, { ...note });
  return Object.getOwnPropertyDescriptor(target, "a")!.configurable;`,
      "exit.value === true",
    ],
    [
      `let written = 0;
  class Box { set b(value: number) { written = 1; } }
  Object.assign(new Box(), { ...note });
  return written;`,
      "exit.value === 0",
    ],
  ])("refuses to assign its keys, which may set a prototype or run a setter: %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(() => isProved(body, claim)).toThrow(
      /can't prove a (?:copy of the keys of note, which may set a prototype or run a setter|value of type any)$/,
    );
  });

  it.each([
    [
      "let written = 0; const copy = { __proto__: { set b(value: number) { written = 1; } }, ...note }; copy.b = 1; return written;",
      "exit.value === 0",
    ],
    [
      "const copy: any = { ...note }; copy.__proto__ = null; return Object.getPrototypeOf(copy) === null;",
      "exit.value === false",
    ],
  ])("refuses to write a key that may run an inherited setter: %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(() => isProved(body, claim)).toThrow(
      /can't prove a (?:write of the key|value of type any$)/,
    );
  });

  it.each([
    ["return Object.keys({ ...note }).length;", "exit.value === 0"],
    ["return Object.entries({ ...note }).length;", "exit.value === 0"],
    ['return JSON.stringify({ ...note }) === "{}";', "exit.value"],
  ])("refuses to list its keys: %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(() => isProved(body, claim)).toThrow(
      /can't prove (?:the keys of a copy of note|a use of note\.toJSON, whose type says nothing about it$)/,
    );
  });

  it.each([
    ['return "a" in { ...note };', "!exit.value"],
    ['return Object.hasOwn({ ...note }, "a");', "!exit.value"],
    ["return new Proxy({ ...note }, {}).a;", "exit.value === undefined"],
    ['const copy = { ...note }; copy.a; return "a" in copy;', "exit.value"],
    ["let total = 0; for (const key in { ...note }) total++; return total;", "exit.value === 0"],
  ])("doesn't guess whether it has a key: %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(false);
    expect(isProvable(body, claim)).toBe(false);
  });

  it.each([
    ["return { ...note, a: 1 }.a;", "exit.value === 1"],
    ["return { ...{ ...note, a: 1 } }.a;", "exit.value === 1"],
    ['return "a" in { ...note, a: 1 };', "exit.value"],
    ["const copy = { ...note }; return typeof copy.a === typeof copy.a;", "exit.value"],
    [
      "class Box { b = 0; } const copy = { __proto__: new Box(), ...note }; copy.b = 1; return copy.b;",
      "exit.value === 1",
    ],
    ["return Object.freeze({ ...note, a: 1 }).a;", "exit.value === 1"],
    ["const made = { a: 1 }; return Object.assign(made, { ...note }) === made;", "exit.value"],
    ["return typeof Object.assign({ a: 1 }, { ...note });", 'exit.value === "object"'],
  ])("still proves what holds for every copy: %s", (body, claim) => {
    expect(holdsInNode(body, claim)).toBe(true);
    expect(isProved(body, claim)).toBe(true);
  });

  it.each([
    ["const { a, ...rest } = { ...note, a: 1 }; return rest.a;", "exit.value === undefined"],
    ["const copy = { ...note }; copy.a = 1; return copy.a;", "exit.value === 1"],
    ['const copy = { ...note }; delete copy.a; return "a" in copy;', "!exit.value"],
  ])("doesn't prove what a getter that changes Object.prototype may break: %s", (body, claim) => {
    const note = {
      get b() {
        Object.defineProperty(Object.prototype, "a", {
          configurable: true,
          get: () => 5,
          set: () => {},
        });
        return 1;
      },
    };
    const put = createPut(body);
    try {
      expect(createClaim(claim)({ ok: true, value: put(note, 1) })).toBe(false);
    } finally {
      Reflect.deleteProperty(Object.prototype, "a");
    }
    expect(isProvable(body, claim)).toBe(false);
  });

  it.each([
    "return Object.getPrototypeOf(Object.assign({}, { ...note })) === Object.prototype;",
    "return Object.assign({}, { ...note }) instanceof Object;",
  ])("doesn't guess a prototype that an assigned key may have set: %s", (body) => {
    expect(holdsInNode(body, "exit.value")).toBe(false);
    expect(isProvable(body, "exit.value")).toBe(false);
  });

  it("refuses to read module state that a getter of the value may change", () => {
    const source = desugar(
      `import { TLA } from "tla";
let total = 1;
export const add = () => {
  total = 5;
};
export const put = (note: any) => {
  const copy = { ...note };
  return total;
};
TLA.contract(put, ({ exit }) => exit.value === 1);
`,
      "spec.ts",
      "prove",
    );
    expect(PROVED.test(compileSymbolicProofSpec({ source, fileName: "spec.ts" }).source)).toBe(
      false,
    );
  });

  it("compares two copies of the same value key by key", () => {
    expect(isProved("return { ...note, a: 1 };", "TLA.eq(exit.value, { ...args[0], a: 1 })")).toBe(
      true,
    );
    expect(() => isProved("return { a: 1, ...note };", "TLA.eq(exit.value, { a: 1 })")).toThrow(
      "TLA.eq of a copy of a value whose type says nothing about it",
    );
  });

  it("doesn't take a key with a dot for a key of an inner object", () => {
    const source = desugar(
      `import { TLA } from "tla";
interface Box {
  inner: { size: number };
}
let count = 0;
export const step = () => {
  count = 1 - count;
};
export const put = (box: Box) => (box as any)["inner.x"] === (box.inner as any).x;
TLA.contract(put, ({ exit }) => exit.ok && exit.value);
`,
      "spec.ts",
      "prove",
    );
    const compiled = compileSymbolicProofSpec({ source, fileName: "spec.ts" });
    expect(PROVED.test(compiled.source)).toBe(false);
  });
});
