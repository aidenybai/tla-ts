import { describe, expect, it } from "vite-plus/test";
import { TlaTypeScriptError } from "../../src/errors";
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
      assumptions: ["Numbers are integers, and no result passes 2^53"],
      modules: new Map(),
      isCompiled: false,
    });
  });

  it.each([
    ["the translation", COUNTER],
    ["the symbolic run", CELLS],
    ["JS.tla", CLOSURE],
  ])("says that a proof through %s takes numbers for integers", async (_name, source) => {
    const proof = await getProgramProof({ source, fileName: "program.ts" });
    expect(proof.assumptions).toContain("Numbers are integers, and no result passes 2^53");
  });

  it("proves a contract on an argument whose type holds itself", async () => {
    const source = `import { TLA } from "tla";
interface Tree { value: number; children: Tree[] }
export const reset = (tree: Tree) => { tree.value = 0; return tree.value + tree.children.length; };
TLA.contract(reset, ({ exit }) => exit.ok && exit.value >= 0);
`;
    const proof = await getProgramProof({ source, fileName: "tree.ts" });
    expect(proof).toMatchObject({ isCompiled: false });
    expect(proof.source).toContain("THEOREM");
  });

  it("assumes nothing about numbers for a program without any", async () => {
    const source = `let isOpen = false;
export const toggle = () => {
  isOpen = !isOpen;
};
export const isKnown = () => isOpen || !isOpen;
`;
    const proof = await getProgramProof({ source, fileName: "door.ts" });
    expect(proof.assumptions).toBeUndefined();
  });

  it.each([
    ["any", "JSON.parse(String(count < 2))"],
    ["unknown", "count < 2"],
    ["boolean | undefined", "(count > 5 ? undefined : count < 2)"],
  ])("refuses a check of type %s that may return false", async (type, body) => {
    const source = `${COUNTER}export const isLow = (): ${type} => ${body};\n`;
    await expect(getProgramProof({ source, fileName: "counter.ts" })).rejects.toThrow(
      "tla-ts can't tell whether isLow is an invariant: it may return false",
    );
  });

  it("refuses such a check of a program that only JS.tla covers", async () => {
    const source = `${CLOSURE}export const isLow = (): unknown => count < 2;\n`;
    await expect(getProgramProof({ source, fileName: "closure.ts" })).rejects.toThrow(
      TlaTypeScriptError,
    );
  });

  it.each([
    ["unknown", "count"],
    ["any", "[count][0]"],
    ["boolean | undefined", "(count >= 0 ? undefined : true)"],
  ])("leaves out a getter of type %s that never returns false", async (type, body) => {
    const source = `${COUNTER}export const getCount = (): ${type} => ${body};\n`;
    const proof = await getProgramProof({ source, fileName: "counter.ts" });
    expect(proof.isCompiled).toBe(false);
    expect(proof.source).toMatch(/^Inv == \/\\ TypeOK\n +\/\\ isCounted\n\n/m);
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
