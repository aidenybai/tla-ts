import { describe, expect, it } from "vite-plus/test";
import { getProgramProof } from "../../src/typescript/program-proof";

const getProof = (source: string, files?: ReadonlyMap<string, string>, fileName = "/spec.ts") =>
  getProgramProof({ source, files, fileName });

const CLAIM = "export const isRight = () => size >= 0;\n";

describe("prove refuses a program that doesn't parse", () => {
  it.each([
    [
      "a call that doesn't end",
      `let size = 0;\nexport const add = () => { size = Math.max(size, 1 };\n${CLAIM}`,
      "/spec.ts:2:52 ',' expected.",
    ],
    [
      "two numbers in a row",
      `let size = 0;\nexport const add = () => { size = 1 2; };\n${CLAIM}`,
      "/spec.ts:2:37 ';' expected.",
    ],
    [
      "a brace that nothing opens",
      `let size = 0;\nexport const add = () => { size = 1; }};\n${CLAIM}`,
      "/spec.ts:2:39 Declaration or statement expected.",
    ],
    [
      "a string that doesn't end",
      `let size = 0;\nexport const add = () => { size = 1; };\n${CLAIM}let word = "a;\n`,
      "/spec.ts:4:15 Unterminated string literal.",
    ],
    [
      "a law that doesn't parse",
      'import { TLA } from "tla";\nTLA.forall((size: number) => { const same = size 1; return same === size; });\n',
      /^\/spec\.ts:2:\d+ ',' expected\.$/,
    ],
  ])("refuses %s", async (_title, source, message) => {
    await expect(getProof(source)).rejects.toThrow(message);
  });

  it("refuses a file that the program imports", async () => {
    const source = `import { add } from "./add.ts";\nlet size = 0;\nexport const step = () => { size = add(size); };\n${CLAIM}`;
    const getWith = (add: string) => getProof(source, new Map([["/add.ts", add]]));
    await expect(
      getWith("export const add = (size: number) => size + 1;\n"),
    ).resolves.toBeDefined();
    await expect(getWith("export const add = (size: number) => size + 1 1;\n")).rejects.toThrow(
      "/add.ts:1:47 ',' expected.",
    );
  });

  it("proves syntax that Node runs and TypeScript reports", async () => {
    const source = `class Count {
  #size = 1;
  static read(count?: Count) {
    return count?.#size ?? 0;
  }
}
let size = 0;
export const step = () => { size = Count.read(new Count()); };
${CLAIM}`;
    await expect(getProof(source)).resolves.toBeDefined();
  });

  it("refuses a JavaScript file", async () => {
    const source = `let size = 0;\nexport const add = () => { size = Math.max(size, 1 };\n${CLAIM}`;
    await expect(getProof(source, undefined, "/spec.js")).rejects.toThrow(
      "/spec.js:2:52 ',' expected.",
    );
  });
});
