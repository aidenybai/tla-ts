import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const ASSUMPTION = "run changes nothing that the laws and the contracts read";

const prove = (code: string, read: string) => {
  const source = desugar(
    `import { TLA } from "tla";
${code}
export const holds = TLA.forall((step: 0 | 1) => ${read} + step < 3);
`,
    "/spec.ts",
    "prove",
  );
  try {
    const spec = compileSymbolicProofSpec({ source, fileName: "/spec.ts", files: new Map() });
    const claim = /\nholds ==\n([\s\S]*?)\n\n/.exec(spec.source)?.[1].trim();
    return { claim, assumptions: spec.assumptions ?? [] };
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return { claim: "refused", assumptions: [] };
    throw error;
  }
};

const write = (statement: string) =>
  `export const run = async (): Promise<void> => { await 1; ${statement} };`;

describe("a law beside an export that the prover can't follow", () => {
  it.each([
    ['class Tool { static "count" = 0; }', 'Tool["count"] = 1;', 'Tool["count"]'],
    ['const key = "count"; class Tool { static [key] = 0; }', "Tool[key] = 1;", "Tool[key]"],
    ["class Tool { static 1 = 0; }", "Tool[1] = 1;", "Tool[1]"],
    ["class Tool {} (Tool as any).count = 0;", "(Tool as any).count = 1;", "(Tool as any).count"],
    [
      'class Base { static "count" = 0; } class Tool extends Base {}',
      'Base["count"] = 1;',
      'Tool["count"]',
    ],
  ])("proves from %s and %s what it reads from a field", (create, statement, read) => {
    const proof = prove(`${create} ${write(statement)}`, read);
    expect(proof.claim).toBe("TRUE");
    expect(proof.assumptions).toContain(ASSUMPTION);
  });

  it("proves where only a part of the export can't be followed", () => {
    const code = `class Tool {
  static #count = 0;
  static read(): number { return Tool.#count; }
  static raise(): void { void Promise.resolve().then(() => { Tool.#count = 1; }); }
}
export const run = (): void => { Tool.raise(); };`;
    const proof = prove(code, "Tool.read()");
    expect(proof.claim).toBe("TRUE");
    expect(proof.assumptions).toContain(ASSUMPTION);
  });

  it.each([
    ["class Tool { static zero() { return 0; } }", "Tool.zero = () => 1;", "Tool.zero()"],
    ['class Tool { static "zero" = () => 0; }', 'Tool["zero"] = () => 1;', 'Tool["zero"]()'],
    [
      "class Base { static zero() { return 0; } } class Tool extends Base {}",
      "Tool.zero = () => 1;",
      "Tool.zero()",
    ],
    ["class Tool { static count = 0; }", "Tool.count = 1;", "Tool.count"],
  ])("refuses for %s where the export runs %s", (create, statement, read) => {
    expect(prove(`${create} ${write(statement)}`, read).claim).toBe("refused");
  });
});
