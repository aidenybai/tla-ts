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

const COUNTS = "counts: { [key: string]: number }";
const VALUE = "value: { a: number }";

const createClaim = (given: string, body: string, claim: string) => `
export const put = (${given}): any => { ${body} };
TLA.contract(put, ({ args, exit, pre }) => !exit.ok || ${claim});
`;

describe("the proof of a key that every object inherits", () => {
  it.each([
    [COUNTS, "return typeof counts.toString;", 'exit.value === "function"'],
    [COUNTS, "return typeof counts.toString;", 'exit.value === "number"'],
    [
      COUNTS,
      "const kind = typeof counts.toString; return kind === 'function' || kind === 'number';",
      "exit.value === true",
    ],
    [VALUE, 'return value.hasOwnProperty("a");', "exit.value === true"],
    [COUNTS, 'return typeof counts["constructor"];', 'exit.value === "function"'],
    [COUNTS, 'return Object.hasOwn(counts, "toString");', "exit.value === false"],
    [COUNTS, 'return Object.hasOwn(counts, "toString");', "exit.value === true"],
    [COUNTS, 'return "toString" in counts;', "exit.value === true"],
    [COUNTS, 'return "toString" in counts;', "exit.value === false"],
    [COUNTS, "return (counts as any).valueOf === 1;", "exit.value === false"],
    [COUNTS, "return counts.toString === ({} as any).toString;", "exit.value === true"],
    [
      `${COUNTS}, call: () => void`,
      'call(); return Object.hasOwn(counts, "toString");',
      "exit.value === false",
    ],
    [
      `${COUNTS}, call: () => void`,
      "delete counts.a; call(); return counts.a;",
      "exit.value === undefined",
    ],
    [
      `${COUNTS}, call: () => void`,
      "delete (counts as any).toString; call(); return typeof counts.toString;",
      'exit.value === "function"',
    ],
    [
      `${COUNTS}, call: () => void`,
      "const first = typeof counts.toString; call(); return first === typeof counts.toString;",
      "exit.value === true",
    ],
    [
      `${COUNTS}, call: () => void`,
      'if (typeof counts.toString === "function") return 1; call(); return typeof counts.toString;',
      'exit.value === 1 || exit.value === "number"',
    ],
    [
      `${COUNTS}, call: () => void`,
      "(counts as any).toString = 1; call(); return (counts as any).toString;",
      "exit.value === 1",
    ],
    [
      `${COUNTS}, call: () => void`,
      "call(); return counts.a;",
      "pre((args as any)[0].a) === undefined",
    ],
    [
      `${COUNTS}, call: () => void`,
      'if (!Object.hasOwn(counts, "toString")) return true; call(); return Object.hasOwn(counts, "toString");',
      "exit.value === true",
    ],
    [
      `${COUNTS}, call: () => void`,
      'if (Object.hasOwn(counts, "toString")) return false; call(); return Object.hasOwn(counts, "toString");',
      "exit.value === false",
    ],
  ])("doesn't take it from the prototype alone: %s, %s, %s", (given, body, claim) => {
    expect(isProved(createClaim(given, body, claim))).toBe(false);
  });

  it("knows only the type of in for a value of any type", () => {
    const body = 'return "a" in (value as any);';
    const claim = (text: string) => createClaim("value: unknown", body, text);
    expect(isProved(claim('typeof exit.value === "boolean"'))).toBe(true);
    expect(isProved(claim("exit.value === true"))).toBe(false);
    expect(isProved(claim("exit.value === false"))).toBe(false);
    expect(isProved(claim("false"))).toBe(false);
  });

  it.each([
    [
      "value: unknown",
      'if (typeof value !== "string") return true; "a" in (value as any); return false;',
      "exit.value === true",
      "exit.value === false",
    ],
    [
      "value: unknown",
      'let count = 0; const key: any = { toString: () => { count += 1; return "a"; } }; key in (value as any); return count;',
      "exit.value === 1",
      "exit.value === 0",
    ],
    [
      COUNTS,
      'return ("a" in counts) === Object.hasOwn(counts, "a");',
      "exit.value === true",
      "exit.value === false",
    ],
  ])("follows in: %s, %s", (given, body, right, wrong) => {
    expect(isProved(createClaim(given, body, right))).toBe(true);
    expect(isProved(createClaim(given, body, wrong))).toBe(false);
  });

  it("lets in run the code of a value of any type", () => {
    const given = "value: unknown, item: { a: number }";
    const body = 'item.a = 1; "a" in (value as any); return item.a;';
    expect(isProved(createClaim(given, body, 'typeof exit.value === "number"'))).toBe(true);
    expect(isProved(createClaim(given, body, "exit.value === 1"))).toBe(false);
  });

  it.each([
    [COUNTS, "(counts as any).toString = 1; return counts.toString;", "exit.value === 1"],
    [
      COUNTS,
      "(counts as any).hasOwnProperty = 1; return counts.hasOwnProperty;",
      "exit.value === 1",
    ],
    [
      COUNTS,
      "(counts as any).valueOf = 1; (counts as any).valueOf += 1; return counts.valueOf;",
      "exit.value === 2",
    ],
    [COUNTS, "counts.a = 2; (counts as any).toString = 1; return counts.a;", "exit.value === 2"],
    [
      COUNTS,
      "const kind = typeof counts.toString; return kind === 'function' || kind === 'number' || kind === 'undefined';",
      "exit.value === true",
    ],
    [
      COUNTS,
      'delete (counts as any).toString; return Object.hasOwn(counts, "toString");',
      "exit.value === false",
    ],
    [COUNTS, 'delete counts.a; return Object.hasOwn(counts, "a");', "exit.value === false"],
    [COUNTS, "delete counts.a; return counts.a;", "exit.value === undefined"],
    [COUNTS, "delete counts.a; counts.a = 3; return counts.a;", "exit.value === 3"],
    [VALUE, "(value as any).toString = 1; value.a = 2; return value.a;", "exit.value === 2"],
    [VALUE, 'return Object.hasOwn(value, "a");', "exit.value === true"],
    [
      "given: number",
      "const made: { [key: string]: number } = { a: given }; return typeof made.toString;",
      'exit.value === "function"',
    ],
    ["list: number[]", "return typeof list.push;", 'exit.value === "function"'],
  ])("keeps what a program knows of it: %s, %s, %s", (given, body, claim) => {
    expect(isProved(createClaim(given, body, claim))).toBe(true);
  });
});
