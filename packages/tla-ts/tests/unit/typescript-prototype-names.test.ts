import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const ASSUMPTION = "work changes nothing that the laws and the contracts read";

const LAW = `
class Kept { read() { return 0; } static zero() { return 0; } }
export const holds = TLA.forall((step: 0 | 1) => LAW);
`;

const prove = (code: string) => {
  try {
    const source = desugar(`import { TLA } from "tla";\n${code}`, "/spec.ts", "prove");
    const spec = compileSymbolicProofSpec({ source, fileName: "/spec.ts", files: new Map() });
    const claim = /\n(?:holds|runContract\w*) ==\n([\s\S]*?)\n\n/.exec(spec.source);
    return { claim: claim?.[1].trim(), assumptions: spec.assumptions ?? [] };
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return { claim: "refused", assumptions: [] };
    throw error;
  }
};

const proveLaw = (code: string, law: string) => prove(`${code}\n${LAW.replace("LAW", law)}`);

const MAX = "Math.max(step, 1) < 2";
const INCLUDES = "[0, 1].includes(step)";
const READ = "new Kept().read() + step < 2";
const ZERO = "Kept.zero() + step < 2";

const copyWith = (guard: string) =>
  `export const work = (into: any, from: any): any => { for (const key of Object.keys(from)) { ${guard} into[key] = from[key]; } };`;

describe("laws beside an export that names a prototype", () => {
  it.each([
    'if (key === "__proto__") continue;',
    'if (key == "constructor") continue;',
    'if (["__proto__", "constructor", "prototype"].includes(key)) continue;',
    'const unsafe = new Set(["__proto__"]); if (unsafe.has(key)) continue;',
    'switch (key) { case "__proto__": continue; }',
    'if (Object.hasOwn(from, "__proto__")) throw new Error("__proto__");',
    'if ("constructor" in from) continue;',
    "if (from.constructor) continue;",
    "if (Object.getPrototypeOf(from) !== Object.prototype) continue;",
    "const link = Object.getPrototypeOf(from); if (link === null) continue;",
  ])("prove them where a copy skips a key by %s", (guard) => {
    for (const law of [MAX, INCLUDES, READ]) {
      const proof = proveLaw(copyWith(guard), law);
      expect(proof.claim).toBe("TRUE");
      expect(proof.assumptions).toContain(ASSUMPTION);
    }
  });

  it.each([
    "const made = new from.constructor(); for (const key in from) made[key] = from[key];",
    "const made: any = {}; made.__proto__ = from.__proto__; made[key] = from[key];",
    "const made = Object.create(Object.getPrototypeOf(from)); made[key] = from[key];",
    "const { constructor: kind } = from; into[key] = kind;",
    "into.prototype[key] = from.prototype[key];",
    "into.__proto__ = from; into[key] = 1;",
    "into.prototype = Object.create(from.prototype);",
    "into[key] = (globalThis as any)[key];",
    "const root: any = globalThis; root.__cache ??= {}; root.__cache[key] = from;",
    "into[key] = key in globalThis;",
    "const makers: any = { Map, text: String }; into[key] = makers[key](from);",
    "into[key] = (Function as any)[key];",
    "for (const made of [new Kept()] as any[]) made[key] = from;",
    "Object.setPrototypeOf(from, into.prototype);",
  ])("prove them where the export runs %s", (body) => {
    const code = `export const work = (into: any, from: any, key: string): any => { ${body} };`;
    for (const law of [MAX, INCLUDES, READ]) {
      const proof = proveLaw(code, law);
      expect(proof.claim).toBe("TRUE");
      expect(proof.assumptions).toContain(ASSUMPTION);
    }
  });

  it.each(["step < Number.MAX_SAFE_INTEGER", 'typeof Symbol.iterator === "symbol" && step < 2'])(
    "prove %s, which no code can change",
    (law) => {
      const body = "const tools: any = { Number, Symbol }; tools[key][key] = value;";
      const code = `export const work = (key: string, value: any): any => { ${body} };`;
      expect(proveLaw(code, law).claim).toBe("TRUE");
    },
  );

  it.each([
    "const tools: any = { Math }; tools.Math[key] = value;",
    "for (const one of [Math] as any[]) one[key] = value;",
    "Object.assign([Math][0], value);",
  ])("prove only what stays true where %s may add a key", (body) => {
    const code = `export const work = (key: string, value: any): any => { ${body} };`;
    for (const law of ['!("extra" in Math)', "(Math as any).extra === undefined"]) {
      expect(proveLaw(code, `${law} && step < 2`).claim).toBe("refused");
    }
    expect(proveLaw(code, "(Number as any).extra === undefined && step < 2").claim).toBe("TRUE");
  });

  it("prove a method of an instance where the export may write any static field", () => {
    const code =
      "export const work = (key: string, value: any) => { (Kept as any)[key] = value; };";
    expect(proveLaw(code, READ).claim).toBe("TRUE");
    expect(proveLaw(code, ZERO).claim).toBe("refused");
  });

  it("prove them where an error class sets the prototype of its instance", () => {
    const code = `
class Failed extends Error {
  constructor(text: string) { super(text); Object.setPrototypeOf(this, new.target.prototype); }
}
export const work = (key: string, value: any): any => {
  const made: any = new Failed(key); made[key] = value; return made;
};`;
    for (const law of [MAX, INCLUDES, READ]) expect(proveLaw(code, law).claim).toBe("TRUE");
  });

  it.each([
    ["(Math as any)[key] = value;", MAX],
    ["const own: any = Math; own[key] = value;", MAX],
    ["(globalThis as any)[key] = value;", MAX],
    ["(globalThis as any).Math[key] = value;", MAX],
    ["(globalThis as any)[key].max = value;", MAX],
    ['held.constructor.constructor("Math.max = () => 9")();', MAX],
    ['const { constructor: made } = Math.max as any; made("Math.max = () => 9")();', MAX],
    ["(Array.prototype as any)[key] = value;", INCLUDES],
    ["Object.getPrototypeOf([])[key] = value;", INCLUDES],
    ["([] as any).constructor.prototype[key] = value;", INCLUDES],
    ['held["__proto__"].includes = value;', INCLUDES],
    ["Object.getPrototypeOf(held).includes = value;", INCLUDES],
    ["held.constructor.prototype.includes = value;", INCLUDES],
    ["const { constructor: made } = held; made.prototype.includes = value;", INCLUDES],
    ["const held: any = { own: ([] as any).__proto__ }; held.own[key] = value;", INCLUDES],
    ["(Kept.prototype as any)[key] = value;", READ],
    ["const { prototype: own } = Kept as any; own[key] = value;", READ],
    ["for (const own of [Kept.prototype] as any[]) own[key] = value;", READ],
    ["Object.getPrototypeOf(new Kept())[key] = value;", READ],
    ["held.constructor.prototype.read = value;", READ],
    ["const own: any = key ? Kept : held; own[key] = value;", ZERO],
  ])("refuse them where the export runs %s", (body, law) => {
    const code = `export const work = (held: any, key: string, value: any): any => { ${body} };`;
    expect(proveLaw(code, law).claim).toBe("refused");
  });
});

describe("a contract on a function that names a prototype", () => {
  const createClaim = (guard: string) => `
export const run = (held: any, key: string, value: any): number => {
  ${guard}
  return [1].map((one) => one + 1).length;
};
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === 1);
`;

  it.each([
    'if (key === "__proto__") throw new Error("no");',
    'if (["__proto__", "constructor"].includes(key)) throw new Error("no");',
    'switch (key) { case "__proto__": throw new Error("no"); }',
  ])("proves where it only compares the name in %s", (guard) => {
    expect(prove(createClaim(guard)).claim).toBe("TRUE");
  });

  it.each([
    'held["__proto__"][key] = value;',
    'const name = "__proto__"; held[name][key] = value;',
    'held[key === "x" ? "__proto__" : key][key] = value;',
    'Reflect.get(held, "__proto__")[key] = value;',
    "Object.getPrototypeOf(held)[key] = value;",
    "const kind = held.constructor; kind.prototype[key] = value;",
  ])("refuses where it may change the prototype by %s", (body) => {
    expect(prove(createClaim(body)).claim).toBe("refused");
  });

  it("refuses where it may change the prototype of a list that the module keeps", () => {
    const proof = prove(`
const kept: any = [];
export const run = (key: string, other: string): any => {
  (kept[key] ??= {})[other] = () => false;
  return [1].includes(1);
};
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === true);
`);
    expect(proof.claim).toBe("refused");
  });
});
