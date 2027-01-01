import { describe, expect, it } from "vite-plus/test";
import { getProgramProof } from "../../src/typescript/program-proof";

const getStep = async (
  source: string,
  files?: ReadonlyMap<string, string>,
  fileName = "/spec.ts",
) => {
  const proof = await getProgramProof({ source, files, fileName });
  return /\nstep ==([^]*?)\nNext ==/.exec(proof.source)?.[1].replaceAll(/\s+/g, " ").trim();
};

const getProgram = (declarations: string, next: string) =>
  `${declarations}\nlet size = 0;\nexport const step = () => { size = ${next}; };\nexport const isRight = () => size !== 7;\n`;

describe("prove reads a name that Node reads and TypeScript reports", () => {
  it.each([
    ["constants", "const _\u0897 = 3; const a\u0897 = 4;", "_\u0897 + a\u0897", "size' = v__ + a_"],
    [
      "constants beside a function type in a union",
      "let last: null | () => void = null; const _\u0897 = 3; const a\u0897 = 4;",
      "_\u0897 + a\u0897",
      "/\\ size' = 7",
    ],
    [
      "parameters",
      "const add = (_\u0897: number, a\u0897: number) => _\u0897 + a\u0897;",
      "new (class { b = add(3, 4); })().b",
      "/\\ size' = 7",
    ],
    ["a function", "function a\u0897() { return 7; }", "a\u0897()", "size' = a_"],
    ["a class", "class A\u0897 { b = 7; }", "new A\u0897().b", "/\\ size' = 7"],
    [
      "fields of a class",
      "class Box { _\u0897 = 3; a\u0897 = 4; }",
      "((box: Box) => box._\u0897 + box.a\u0897)(new Box())",
      "/\\ size' = 7",
    ],
    [
      "shorthand properties",
      "const _\u0897 = 3; const a\u0897 = 4; const box = { _\u0897, a\u0897 };",
      "box._\u0897 + box.a\u0897",
      "/\\ size' = 7",
    ],
    [
      "a name that the program reads",
      "const box = { a\u0897: 1 };",
      'Object.keys(box)[0] === "a\u0897" ? 7 : 0',
      "/\\ size' = 7",
    ],
    [
      "a field named with an escaped static",
      "class Box { st\\u0061tic\n b = 7; }",
      "new Box().b",
      "/\\ size' = 7",
    ],
    [
      "a method after a field named with an escaped static",
      "class Box { st\\u0061tic\n b() { return 7; } }",
      "new Box().b()",
      "/\\ size' = 7",
    ],
  ])("of %s", async (_title, declarations, next, step) => {
    expect(await getStep(getProgram(declarations, next))).toBe(step);
  });

  it("beside names spelled with $ and _", async () => {
    const declarations =
      "const $$ = 1; const _$ = 2; const _\u0897 = 3; const __ = 4; class Box { c = 0; }";
    expect(
      await getStep(
        getProgram(declarations, "new Box().c + $$ * 1000 + _$ * 100 + _\u0897 * 10 + __"),
      ),
    ).toBe("/\\ size' = 1234");
  });

  it("in a file with JSX", async () => {
    const declarations =
      "const view = (a\u0897: string) => <b title={a\u0897}>{[1].map((b\u0897) => <i>{b\u0897}</i>)}</b>; const _\u0897 = 3; const a\u0897 = 4;";
    const source = getProgram(declarations, "_\u0897 + a\u0897");
    expect(await getStep(source, undefined, "/spec.tsx")).toBe("/\\ size' = 7");
  });

  it("in a file that the program imports", async () => {
    const source =
      'import { a\u0897 } from "./box.mjs";\nlet size = 0;\nexport const step = () => { size = a\u0897(); };\nexport const isRight = () => size !== 7;\n';
    const files = new Map([["/box.mjs", "export const a\u0897 = () => 7;\n"]]);
    expect(await getStep(source, files, "/spec.mjs")).toBe("size' = a_");
  });

  it.each([
    ["an export of a CommonJS file", "exports._\u0897 = 7;", "_\u0897"],
    [
      "a CommonJS file's own variables",
      "const _\u0897 = 3; const a\u0897 = 4; exports.size = _\u0897 + a\u0897;",
      "size",
    ],
    ["a CommonJS file's variable await", "var await = 6; exports.size = await + 1;", "size"],
    ["a CommonJS file's HTML-like comment", "exports.size = 7 <!-- 1\n;", "size"],
  ])("in %s", async (_title, text, name) => {
    const source = `import { ${name} as read } from "./part.cjs";\nlet last = 0;\nexport const step = () => { last = read; };\nexport const isRight = () => last !== 7;\n`;
    expect(await getStep(source, new Map([["/part.cjs", text]]), "/spec.mjs")).toBe(
      "/\\ last' = 7",
    );
  });

  it("in the text of a function that the program makes", async () => {
    const source = getProgram("", 'new Function("_\u0897", "return _\u0897 + 3")(4)');
    expect(await getStep(source)).toBe("/\\ size' = 7");
  });

  it("and shows it in an error at its own position", async () => {
    const source = getProgram("const a\u0897 = 7; export const b\u0897 = a\u0897;", "1");
    await expect(getStep(source)).rejects.toThrow(
      "/spec.ts:1:28 tla-ts can't prove the exported value b\u0897",
    );
  });

  it("and leaves a program with the same text as written for the next run", async () => {
    const source = getProgram("const _\u0897 = 3; const a\u0897 = 4;", "_\u0897 + a\u0897");
    const plain = source.replaceAll("\u0897", "$");
    const steps = [await getStep(plain), await getStep(source), await getStep(plain)];
    expect(steps).toEqual(["size' = v__ + a_", "size' = v__ + a_", "size' = v__ + a_"]);
  });
});

describe("prove reads a property name that TLA+ has no field for", () => {
  it.each(["\u00e9", "$a", "_1"])("as %s", async (name) => {
    const source = `let size = 0;\nexport const step = () => { const box = { ${name}: 7 }; size = box.${name}; };\nexport const isRight = () => size !== 7;\n`;
    expect(await getStep(source)).toBe("/\\ size' = 7");
  });

  it("and proves a contract over an object whose type has a symbol as a key", async () => {
    const source = `import { TLA } from "tla";
const mark: unique symbol = Symbol("own");
interface Item { id: number; [mark]: true }
export const run = ((item: Item): number => item.id) as (item: Item) => number;
TLA.contract(run, ({ args, exit }) => exit.ok && exit.value === args[0].id);
`;
    await expect(
      getProgramProof({ source, files: new Map(), fileName: "/spec.ts" }),
    ).resolves.toMatchObject({ isCompiled: false });
  });

  it("and leaves out an object that the program never reads", async () => {
    const source = `let list: number[] = [];\nexport const step = () => { const box = { \u00e9: 1 }; list = [...list, list.length]; };\nexport const isRight = () => list.length >= 0;\n`;
    expect(await getStep(source)).toBe("list' = Append(list, Len(list))");
  });

  it("and refuses it in the state", async () => {
    const source = `let state: { \u00e9: number } = { \u00e9: 0 };\nexport const step = () => { state = { \u00e9: state.\u00e9 + 1 }; };\nexport const isRight = () => state.\u00e9 >= 0;\n`;
    await expect(getStep(source)).rejects.toThrow(
      "/spec.ts:1:30 tla-ts can't prove the property \u00e9: TLA+ has no field of that name",
    );
  });
});
