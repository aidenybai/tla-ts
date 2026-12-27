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

const CELLS = `interface Cell { value: number }
let cur: Cell = { value: 0 };
let saved: Cell = cur;
let count = 0;
export const bump = () => {
  cur.value += 1;
  count += 1;
};
export const fresh = () => {
  cur = { value: 0 };
  saved = cur;
  count = 0;
};
export const isShared = () => saved === cur;
export const tracks = () => saved.value === count;
`;

const getProofObligations = async (source: string) => {
  const proof = await getProgramProof({ source, fileName: "program.ts" });
  expect(proof.isCompiled).toBe(true);
  return getObligations(
    [{ file: "program.tla", source: proof.source }],
    (name) => {
      const text = proof.modules.get(name) ?? TLAPM_LIBRARY.get(name);
      return text === undefined ? undefined : { file: `${name}.tla`, source: text };
    },
    { isRecursionOpaque: true, isContextPruned: true },
  ).flatMap((result) => result.obligations);
};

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
    expect((await getProofObligations(CLOSURE)).length).toBeGreaterThan(0);
  });

  it("adds fewer than 100 obligations for a further write to an object", async () => {
    const written = CELLS.replace("cur.value += 1;", "cur.value += 1;\n  cur.value += 1;");
    const before = await getProofObligations(CELLS);
    const after = await getProofObligations(written);
    expect(after.length - before.length).toBeLessThan(100);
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
