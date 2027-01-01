import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const ASSUMPTION = "work changes nothing that the laws and the contracts read";

const AT = "[step, 2].at(0) === step";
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
    ["if (!Array.prototype.at) Array.prototype.at = (() => 7) as any;", [AT, MAP, CONCAT]],
    ['if (!("at" in Array.prototype)) (Array.prototype as any).at = () => 7;', [AT, MAP]],
    [
      'if (typeof Array.prototype.at !== "function") { Array.prototype.at = (() => 7) as any; }',
      [AT],
    ],
    ["if (Array.prototype.at === undefined) Array.prototype.at = (() => 7) as any;", [AT]],
    ["if (Array.prototype.at) return; Array.prototype.at = (() => 7) as any;", [AT]],
    ["if (Array.prototype.at) { } else Array.prototype.at = (() => 7) as any;", [AT]],
    ["Array.prototype.at ||= (() => 7) as any;", [AT]],
    ["Array.prototype.at || (Array.prototype.at = (() => 7) as any);", [AT]],
    ["Math.trunc = Math.trunc || (() => 7);", [TRUNC]],
    ["Math.trunc = Math.trunc ? Math.trunc : () => 7;", [TRUNC]],
    ["if (!Object.hasOwn) (Object as any).hasOwn = () => 7;", [OWN]],
    [
      'if (!Object.prototype.hasOwnProperty.call(Array.prototype, "at")) Array.prototype.at = (() => 7) as any;',
      [AT],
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
    for (const law of [AT, MAP, MAX, TRUNC, OWN]) {
      expect(prove(run(body, setup), law).claim).toBe("TRUE");
    }
  });

  it("prove them where the key is a parameter that the code checks", () => {
    const body = "if (!(key in Array.prototype)) (Array.prototype as any)[key] = 7;";
    for (const law of [AT, MAP, CONCAT]) {
      expect(prove(run(body, "", "key: string"), law).claim).toBe("TRUE");
    }
  });

  it.each([
    ["if (Array.prototype.at) Array.prototype.at = (() => 7) as any;", "", AT],
    ['if ("at" in Array.prototype) Array.prototype.at = (() => 7) as any;', "", AT],
    ['if (!("extra" in Array.prototype)) Array.prototype.at = (() => 7) as any;', "", AT],
    ["if (!Array.prototype.at) { } else Array.prototype.at = (() => 7) as any;", "", AT],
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
