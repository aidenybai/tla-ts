import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const ASSUMPTION = "work changes nothing that the laws and the contracts read";

const READING_AT = "[step, 2].at(0) === step";
const MAP = "[step].map((one) => one).length === 1";
const MAX = "Math.max(step, 1) < 2";
const TRUNC = "Math.trunc(step) === step";
const OWN = 'Object.hasOwn({ step }, "step")';
const CONCAT = "[step].concat([2]).length === 2";

const prove = (code: string, law: string) => {
  const text = `import { TLA } from "tla";
${code}
export const holds = TLA.forall((step: 0 | 1) => ${law});`;
  try {
    const source = desugar(text, "/spec.ts", "prove");
    const spec = compileSymbolicProofSpec({ source, fileName: "/spec.ts", files: new Map() });
    const claim = /\nholds ==\n([\s\S]*?)\n\n/.exec(spec.source)?.[1].trim();
    return { claim, assumptions: spec.assumptions ?? [] };
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return { claim: "refused", assumptions: [] };
    throw error;
  }
};

const run = (body: string, setup = "", parameters = "") =>
  `${setup}
export const work = async (${parameters}): Promise<void> => { await null; ${body} };`;

const ADD_IF_MISSING =
  "const define = (target: any, key: string, value: unknown) => { if (!(key in target)) target[key] = value; };";
const LEAVE_IF_PRESENT =
  "function define(target: any, key: string, value: unknown) { if (key in target) return; Object.defineProperty(target, key, { value }); }";
const PUT = "const put = (target: any, key: string) => { target[key] = () => 7; };";
const EXTRAS = "const extras: any = { extra: () => 7, max: () => 7 };";

describe("laws beside an export that adds keys to JavaScript's own objects", () => {
  it.each([
    ["if (!Array.prototype.at) Array.prototype.at = (() => 7) as any;", [READING_AT, MAP, CONCAT]],
    ['if (!("at" in Array.prototype)) (Array.prototype as any).at = () => 7;', [READING_AT, MAP]],
    [
      'if (typeof Array.prototype.at !== "function") { Array.prototype.at = (() => 7) as any; }',
      [READING_AT],
    ],
    ["if (Array.prototype.at === undefined) Array.prototype.at = (() => 7) as any;", [READING_AT]],
    ["if (Array.prototype.at) return; Array.prototype.at = (() => 7) as any;", [READING_AT]],
    ["if (Array.prototype.at) { } else Array.prototype.at = (() => 7) as any;", [READING_AT]],
    ["Array.prototype.at ||= (() => 7) as any;", [READING_AT]],
    ["Array.prototype.at || (Array.prototype.at = (() => 7) as any);", [READING_AT]],
    ["Math.trunc = Math.trunc || (() => 7);", [TRUNC]],
    ["Math.trunc = Math.trunc ? Math.trunc : () => 7;", [TRUNC]],
    ["if (!Object.hasOwn) (Object as any).hasOwn = () => 7;", [OWN]],
    [
      'if (!Object.prototype.hasOwnProperty.call(Array.prototype, "at")) Array.prototype.at = (() => 7) as any;',
      [READING_AT],
    ],
    ['for (const key of ["extra", "other"]) (Math as any)[key] = 1;', [MAX, MAP]],
    ['for (const key of ["extra", "max"]) if (!(key in Math)) (Math as any)[key] = 1;', [MAX]],
    [
      'for (const key of ["extra", "max"]) { if (key in Math) continue; (Math as any)[key] = 1; }',
      [MAX],
    ],
    ['["extra", "other"].forEach((key) => { (Array.prototype as any)[key] = 1; });', [MAP, CONCAT]],
    ["Object.defineProperties(Array.prototype, { extra: { value: 1 } });", [MAP, CONCAT]],
    ["Object.setPrototypeOf(Math, { extra: 7 });", [MAX, MAP]],
    ['(Array.prototype as any)[Symbol("own")] = 1;', [MAP, CONCAT]],
  ])("prove them beside %s", (body, laws) => {
    for (const law of laws) {
      const proof = prove(run(body), law);
      expect(proof.claim).toBe("TRUE");
      expect(proof.assumptions).toContain(ASSUMPTION);
    }
  });

  it.each([
    ['define(Array.prototype, "at", () => 7); define(Math, "trunc", () => 7);', ADD_IF_MISSING],
    [
      'define(Array.prototype, "at", () => 7); define(Object, "hasOwn", () => 7);',
      LEAVE_IF_PRESENT,
    ],
    ['put(Math, "extra"); put(Object.prototype, "extra");', PUT],
    [
      "for (const [key, value] of Object.entries(extras)) if (!(key in Math)) (Math as any)[key] = value;",
      EXTRAS,
    ],
  ])("prove them beside %s with a helper or a table", (body, setup) => {
    for (const law of [READING_AT, MAP, MAX, TRUNC, OWN]) {
      expect(prove(run(body, setup), law).claim).toBe("TRUE");
    }
  });

  it("prove them where the key is a parameter that the code checks", () => {
    const body = "if (!(key in Array.prototype)) (Array.prototype as any)[key] = 7;";
    for (const law of [READING_AT, MAP, CONCAT]) {
      expect(prove(run(body, "", "key: string"), law).claim).toBe("TRUE");
    }
  });

  it.each([
    ["if (Array.prototype.at) Array.prototype.at = (() => 7) as any;", "", READING_AT],
    ['if ("at" in Array.prototype) Array.prototype.at = (() => 7) as any;', "", READING_AT],
    ['if (!("extra" in Array.prototype)) Array.prototype.at = (() => 7) as any;', "", READING_AT],
    ["if (!Array.prototype.at) { } else Array.prototype.at = (() => 7) as any;", "", READING_AT],
    ["Math.trunc = Math.trunc && (() => 7);", "", TRUNC],
    ["Math.trunc = Math.trunc ? () => 7 : Math.trunc;", "", TRUNC],
    ['for (const key of ["extra", "max"]) (Math as any)[key] = () => 7;', "", MAX],
    ['["extra", "map"].forEach((key) => { (Array.prototype as any)[key] = () => 7; });', "", MAP],
    ['put(Math, "extra"); put(Math, "max");', PUT, MAX],
    ["for (const [key, value] of Object.entries(extras)) (Math as any)[key] = value;", EXTRAS, MAX],
    ["Object.assign(Math, extras);", EXTRAS, MAX],
    ["Object.defineProperties(Math, { max: { value: () => 7 } });", "", MAX],
    ["if (!Array.prototype.at) (Array.prototype as any).at = 1;", "", "!('at' in [step])"],
  ])("refuse them beside %s", (body, setup, law) => {
    expect(prove(run(body, setup), law).claim).not.toBe("TRUE");
  });

  it.each([
    ["Object.assign(Math, {});", ""],
    ["void Object.assign(Math, {});", ""],
    ["(Object.assign(Math, {}), 1);", ""],
    ["step > 0 ? Object.assign(Math, {}) : 1;", "const step = 1;"],
    ["await get();", "const get = async (): Promise<any> => Object.assign(Math, {});"],
    ["step > 0 && Object.assign(Math, {});", "const step = 1;"],
    ["get();", "const get = (): any => Object.assign(Math, {});"],
    ["get();", "function get(): any { return Object.assign(Math, {}); }"],
    ["[1].forEach(() => Object.assign(Math, {}));", ""],
  ])("prove them beside %s, which drops the object", (body, setup) => {
    const code = run(`${body} value.max = () => 7;`, setup, "value: { max: unknown }");
    expect(prove(code, MAX).claim).toBe("TRUE");
  });

  it.each([
    ["const box: any = Object.assign(Math, {}); box.max = () => 7;", ""],
    ["const box: any = Object.defineProperties(Math, {}); box.max = () => 7;", ""],
    ["const box: any = 1 && Object.assign(Math, {}); box.max = () => 7;", ""],
    ["get().max = () => 7;", "const get = (): any => Object.assign(Math, {});"],
    ["get().max = () => 7;", "function get(): any { return Object.assign(Math, {}); }"],
    [
      "(await get()).max = () => 7;",
      "const get = async (): Promise<any> => Object.assign(Math, {});",
    ],
    [
      "get(2).max = () => 7;",
      "const get = (left: number): any => left > 0 ? get(left - 1) : Object.assign(Math, {});",
    ],
    ["give(Math).max = () => 7;", "const give = (target: any) => Object.assign(target, {});"],
  ])("refuse them beside %s, which keeps the object", (body, setup) => {
    expect(prove(run(body, setup), MAX).claim).toBe("refused");
  });

  it.each([
    "(Math as any).extra = 1;",
    "Object.assign(Math, { extra: 1 });",
    'for (const key of ["extra", "other"]) (Math as any)[key] = 1;',
    'if (!("extra" in Math)) (Math as any).extra = 1;',
  ])("refuse a law that lists the keys of Math beside %s", (body) => {
    const listKeys = (host: string, count: number) =>
      `(() => { let count = 0; for (const key in ${host}) count += 1; return count === ${count}; })()`;
    expect(prove(run(body), listKeys("Math", 0)).claim).toBe("refused");
    expect(prove(run(body), listKeys("JSON", 0)).claim).toBe("TRUE");
    expect(prove(run(body), listKeys("[step]", 1)).claim).toBe("TRUE");
    const extend = run(body.replaceAll("Math", "Array.prototype"));
    expect(prove(extend, listKeys("[step]", 1)).claim).toBe("refused");
  });

  it("refuse a law that reads an object whose table the export changes", () => {
    const code = run("table.Math[key] = 5;", "const table: any = { Math };", "key: string");
    expect(prove(code, MAX).claim).toBe("refused");
  });

  it("tell a function's own length from the length of a list", () => {
    const code = run("(Map as any)[key] = 5;", "", "key: string");
    expect(prove(code, MAP).claim).toBe("TRUE");
    expect(prove(code, CONCAT).claim).toBe("TRUE");
    const define = run('Object.defineProperty(Map, "length", { value: 5 });');
    expect(prove(define, MAP).claim).toBe("TRUE");
    expect(prove(define, "Map.length === 0 && step < 2").claim).toBe("refused");
  });

  it("refuse them where the key is a parameter that the code doesn't check", () => {
    const code = run("(Math as any)[key] = 7;", "", "key: string");
    expect(prove(code, MAX).claim).toBe("refused");
    expect(prove(code, MAP).claim).toBe("TRUE");
  });

  it("refuse a read of a key that the export may add", () => {
    const code = run('for (const key of ["extra", "other"]) (Math as any)[key] = 1;');
    expect(prove(code, "(Math as any).extra === undefined && step < 2").claim).toBe("refused");
    expect(prove(code, "(Math as any).third === undefined && step < 2").claim).toBe("TRUE");
  });
});
