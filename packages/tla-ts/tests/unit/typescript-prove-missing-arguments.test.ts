import { describe, expect, it } from "vite-plus/test";
import { getProgramProof } from "../../src/typescript/program-proof";

const prove = (source: string) =>
  getProgramProof({ source: `import { TLA } from "tla";\n${source}`, fileName: "program.ts" });

const COUNT = "export function count(step?: number) { return arguments.length; }\n";

const LIST = "export const list = (...steps: [first: number, second?: number]) => steps.length;\n";

const DEFAULT = "export const size = (step = 2) => step;\n";

describe("a proof of a function with optional arguments", () => {
  it.each([
    [
      "a function that counts them",
      `${COUNT}TLA.contract(count, ({ args, exit }) => exit.ok && exit.value === args.length);`,
    ],
    [
      "a function that counts at most one",
      `${COUNT}TLA.contract(count, ({ exit }) => exit.value === 0 || exit.value === 1);`,
    ],
    [
      "a list with an optional item",
      `${LIST}TLA.contract(list, ({ exit }) => exit.value === 1 || exit.value === 2);`,
    ],
    [
      "a default",
      `${DEFAULT}TLA.contract(size, ({ args, exit }) => args[0] !== undefined || exit.value === 2);`,
    ],
  ])("settles a true contract of %s", async (_title, source) => {
    expect((await prove(source)).checks).toEqual([
      expect.stringMatching(/holds at the end of each of its \d+ paths/),
    ]);
  });

  it.each([
    ["a function that counts them", `${COUNT}TLA.contract(count, ({ exit }) => exit.value === 1);`],
    ["a list with an optional item", `${LIST}TLA.contract(list, ({ exit }) => exit.value === 2);`],
    ["a default", `${DEFAULT}TLA.contract(size, ({ args }) => args.length === 1);`],
  ])("leaves a false contract of %s to the prover, which can't show it", async (...args) => {
    expect((await prove(args[1])).checks).toEqual([]);
  });

  it("lets a method change the state without its optional argument", async () => {
    const proof = await prove(`let count = 0;
export class Tool { put(step?: number) { count = arguments.length; } }
export const next = (step: 0 | 1) => step + 1;
TLA.contract(next, ({ args, exit }) => exit.ok && exit.value === args[0] + 1);
TLA.invariant(() => count < 1);`);
    expect(proof.source).toMatch(/count' = IF \w*isGiven\w* THEN 1 ELSE 0/);
  });
});
