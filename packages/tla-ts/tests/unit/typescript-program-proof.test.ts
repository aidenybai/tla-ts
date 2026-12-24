import { describe, expect, it } from "vite-plus/test";
import { getObligations } from "../../src/obligations";
import { TLAPM_LIBRARY } from "../../src/prover/tlapm-library";
import { getProgramProof } from "../../src/typescript/program-proof";
import { compileProofSpec } from "../../src/typescript/proof";

const COUNTER = `let count = 0;
export const step = () => {
  count += 1;
};
export const isCounted = () => count >= 0;
`;

const CLOSURE = `let count = 0;
const pick = (amounts: number[]) => {
  for (const amount of amounts) {
    if (amount > 0) return () => amount;
  }
  return () => 0;
};
export const step = (amounts: number[]) => {
  count = pick(amounts)();
};
export const isCounted = () => count >= 0;
`;

describe("getProgramProof picks the proof of a program", () => {
  it("takes the translation of a program that it covers", async () => {
    const program = { source: COUNTER, fileName: "counter.ts" };
    expect(await getProgramProof(program)).toEqual({
      ...compileProofSpec(program),
      modules: new Map(),
      isCompiled: false,
    });
  });

  it("writes a proof through JS.tla that parses for a program that the translation rejects", async () => {
    const program = { source: CLOSURE, fileName: "closure.ts" };
    expect(() => compileProofSpec(program)).toThrow("tla-ts can't prove a function returned from");
    const proof = await getProgramProof(program);
    expect(proof.isCompiled).toBe(true);
    const results = getObligations(
      [{ file: "closure.tla", source: proof.source }],
      (name) => {
        const source = proof.modules.get(name) ?? TLAPM_LIBRARY.get(name);
        return source === undefined ? undefined : { file: `${name}.tla`, source };
      },
      { isRecursionOpaque: true, isContextPruned: true },
    );
    expect(results.flatMap((result) => result.obligations).length).toBeGreaterThan(0);
  });

  it.each([
    [
      "a step that JS.tla can't trace",
      COUNTER.replace("count += 1", "count = count / 2"),
      "spec.ts:3:11 tla-ts can't prove / of numbers",
    ],
    [
      "a program without actions",
      "let count = 0;\nexport const isZero = () => count == 0;\n",
      "spec.ts:2:29 tla-ts can't prove count == 0, which coerces its operands",
    ],
    [
      "a module that doesn't exist",
      `import { start } from "./missing";\n${COUNTER.replace("= 0;", "= start;")}`,
      "spec.ts:1:23 tla-ts can't load the module ./missing",
    ],
  ])("throws the translation's error for %s", async (_name, source, message) => {
    await expect(getProgramProof({ source, fileName: "spec.ts" })).rejects.toThrow(message);
  });
});
