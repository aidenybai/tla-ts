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

  it.each([
    [
      "a private name after ?.",
      "class Count { #size = 1; static read(count?: Count) { return count?.#size ?? 0; } }",
      "Count.read(new Count())",
    ],
    ["a function type in a union", "let last: null | () => void = null;", "last === null ? 1 : 0"],
    [
      "a function type in an intersection",
      "let last: null | (object & () => void) = null;",
      "last === null ? 1 : 0",
    ],
    ["a letter of a new Unicode version", "const _\u0897 = 1;", "size + 1"],
    ["a field named with an escape", "class Box { st\\u0061tic\n size = 1; }", "size + 1"],
    ["a type parameter named in", "type Kept<in in> = 1;", "size + 1"],
    [
      "a type parameter named in beside an enum",
      "enum Mode { on, off }\ntype Kept<in in> = 1;",
      "size + 1",
    ],
  ])("proves %s, which Node parses and TypeScript reports", async (_title, declaration, next) => {
    const source = `let size = 0;\n${declaration}\nexport const step = () => { size = ${next}; };\n${CLAIM}`;
    expect((await getProof(source)).isCompiled).toBe(false);
  });

  it("proves a program that imports a file with a variable named await", async () => {
    const source = `import { bump } from "./bump.cjs";\nlet size = 0;\nexport const step = () => { size = bump(size); };\n${CLAIM}`;
    const bump = "var await = 1; var kept = await; exports.bump = (by) => by + 1;\n";
    const files = new Map([["/bump.cjs", bump]]);
    await expect(getProof(source, files, "/spec.mjs")).resolves.toBeDefined();
  });

  it("refuses a variable named await in an ES module", async () => {
    const source = `var await = 1; var kept = await;\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`;
    await expect(getProof(source, undefined, "/spec.mjs")).rejects.toThrow("Expression expected.");
  });

  it.each(["/spec.mjs", "/spec.ts"])("refuses a legacy octal in the ES module %s", async (path) => {
    const source = `const eight = 010;\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`;
    await expect(getProof(source, undefined, path)).rejects.toThrow(
      "Octal literals are not allowed.",
    );
  });

  const getImporting = (start: string) => {
    const source = `import { bump } from "./bump.cjs";\nlet size = 0;\nexport const step = () => { size = bump(size); };\n${CLAIM}`;
    const bump = `${start}const eight = 010; exports.bump = (by) => by + 1;\n`;
    return getProof(source, new Map([["/bump.cjs", bump]]), "/spec.mjs");
  };

  it("proves a program that imports a CommonJS file with a legacy octal", async () => {
    await expect(getImporting("")).resolves.toBeDefined();
  });

  it("refuses a legacy octal in an imported strict CommonJS file", async () => {
    await expect(getImporting('"use strict"; ')).rejects.toThrow(
      "/bump.cjs:1:29 Octal literals are not allowed.",
    );
  });

  const getWithJsx = (jsx: string, declaration: string) =>
    getProof(
      `const view = (a: number) => ${jsx};\n${declaration}\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`,
      undefined,
      "/spec.tsx",
    );

  it.each([
    ["<b>{a}</b>", "let last: null | () => void = null;"],
    ["<b>{a}</b>", "type Kept<in in> = 1;"],
    ["<b>{a}</b>", "const _\u0897 = 1; const pick = <T,>(value: T) => <></>;"],
    [
      "<b title={a} {...{ a }}>{/* none */}{[a].map((b: null | () => void) => <i>{b}</i>)}</b>",
      "type Kept<in in> = 1;",
    ],
  ])("proves the JSX %s beside %s, which Node can't read", async (jsx, declaration) => {
    await expect(getWithJsx(jsx, declaration)).resolves.toBeDefined();
  });

  it.each([
    ["<b>{a}</b>", "const most = Math.max(1, 2;"],
    ["<b>{Math.max(a, 1}</b>", "const last = 1;"],
    ["<b>{[a].map((b) => <i>{Math.max(b, 1}</i>)}</b>", "const last = 1;"],
    ["<b>{a;}</b>", "const last = 1;"],
    ["<b>{a a}</b>", "const last = 1;"],
    ["<b>{a</b>", "const last = 1;"],
    ["<b>{a}</i>", "const last = 1;"],
    ["<b title=>{a}</b>", "const last = 1;"],
    ["<b>{a}", "const last = 1;"],
  ])("refuses the JSX %s beside %s", async (jsx, declaration) => {
    await expect(getWithJsx(jsx, declaration)).rejects.toThrow(
      /^\/spec\.tsx:\d+:\d+ (?!tla-ts can't)/,
    );
  });

  it.each([
    ["a write to a private name after ?.", "o?.#x = 1"],
    ["type arguments after ?.", "o?.b<number>.c"],
  ])("refuses %s in code that no claim reads", async (_title, code) => {
    const source = `class Box { #x = 1; b: any; static change(o: Box) { ${code}; } }\nlet size = 0;\nexport const step = () => { size += 1; };\n${CLAIM}`;
    await expect(getProof(source)).rejects.toThrow("/spec.ts:1:");
  });

  it("refuses a missing parenthesis beside an enum", async () => {
    const source = `enum Mode { on, off }\nlet size = 0;\nexport const add = () => { size = Math.max(size, 1 };\n${CLAIM}`;
    await expect(getProof(source)).rejects.toThrow("/spec.ts:3:52 ',' expected.");
  });

  it("refuses a JavaScript file", async () => {
    const source = `let size = 0;\nexport const add = () => { size = Math.max(size, 1 };\n${CLAIM}`;
    await expect(getProof(source, undefined, "/spec.js")).rejects.toThrow(
      "/spec.js:2:52 ',' expected.",
    );
  });
});
