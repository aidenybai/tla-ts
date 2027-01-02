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

const createClaim = (given: string, format: string, claim: string) => `
export const put = (${given}): any => new Intl.NumberFormat("en", ${format};
TLA.contract(put, ({ args, exit }) => ${claim});
`;

describe("the proof of a number format with options that depend on the state", () => {
  it.each([
    [
      "flag: boolean",
      "{ useGrouping: flag }).format(1000)",
      'args[0] ? "1,000" : "1000"',
      'args[0] ? "1000" : "1,000"',
    ],
    [
      'style: "decimal" | "percent"',
      "{ style }).format(1)",
      'args[0] === "percent" ? "100%" : "1"',
      '"1"',
    ],
  ])("runs each of the values: %s, %s", (given, format, right, wrong) => {
    const claim = (text: string) =>
      createClaim(given, format, `exit.ok && exit.value === (${text})`);
    expect(isProved(claim(right))).toBe(true);
    expect(isProved(claim(wrong))).toBe(false);
  });

  it("runs each of the values of a module variable", () => {
    const claim = (text: string) => `
let digits: 0 | 2 = 0;
export const raise = (next: 0 | 2): void => { digits = next; };
export const put = (): any => new Intl.NumberFormat("en", { minimumFractionDigits: digits }).format(1);
TLA.contract(put, ({ exit, pre }) => exit.ok && exit.value === (${text}));
`;
    expect(isProved(claim('pre(() => digits) === 0 ? "1" : "1.00"'))).toBe(true);
    expect(isProved(claim('"1"'))).toBe(false);
  });

  it("knows only the type of the text for any number", () => {
    const format = "{ maximumFractionDigits: digits }).format(1)";
    const claim = (text: string) => createClaim("digits: number", format, `!exit.ok || ${text}`);
    expect(isProved(claim('typeof exit.value === "string"'))).toBe(true);
    expect(isProved(claim('exit.value === "1"'))).toBe(false);
  });
});
