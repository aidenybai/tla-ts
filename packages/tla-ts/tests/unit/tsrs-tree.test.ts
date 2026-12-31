import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { typescript6 } from "./typescript-6";

const FIXTURES = join(import.meta.dirname, "../fixtures/typescript");

const parse = (compiler: typeof ts, path: string, source: string) =>
  compiler.createSourceFile(path, source, compiler.ScriptTarget.ESNext, true);

const getStrings = (compiler: typeof ts, source: string) => {
  const strings: string[] = [];
  const visit = (node: ts.Node): void => {
    if (compiler.isStringLiteralLike(node)) strings.push(node.text);
    compiler.forEachChild(node, visit);
  };
  visit(parse(compiler, "/model/strings.ts", source));
  return strings;
};

const describeTree = (compiler: typeof ts, path: string, source: string) => {
  const lines: string[] = [];
  const visit = (node: ts.Node, depth: number): void => {
    const text = compiler.isIdentifier(node) || compiler.isLiteralExpression(node) ? node.text : "";
    lines.push(`${depth} ${compiler.SyntaxKind[node.kind]} ${node.pos} ${node.end} ${text}`);
    compiler.forEachChild(node, (child) => visit(child, depth + 1));
  };
  visit(parse(compiler, path, source), 0);
  return lines;
};

describe("the syntax tree that tsrs gives", () => {
  it("keeps the byte order mark that starts a string", () => {
    const source =
      'const values = ["\uFEFF", "\uFEFFa", "a\uFEFF", "\\uFEFFb", `\uFEFFc`, "\uFEFF\uFEFF"];\n';
    expect(getStrings(ts, source)).toEqual([
      "\uFEFF",
      "\uFEFFa",
      "a\uFEFF",
      "\uFEFFb",
      "\uFEFFc",
      "\uFEFF\uFEFF",
    ]);
    expect(getStrings(ts, source)).toEqual(getStrings(typescript6, source));
  });

  it("keeps the lone surrogates of a string", () => {
    const source = 'const values = ["\\uD800", "\\uDC00a", "\\uD83D\\uDE00", "é\\u{1F600}"];\n';
    expect(getStrings(ts, source)).toEqual(["\uD800", "\uDC00a", "\u{1F600}", "é\u{1F600}"]);
  });

  it("gives a JavaScript function its block and not the signature of its @type", () => {
    const source = `/** @type {(value: number) => number} */
function double(value) {
  return value * 2;
}
/** @type {(value: number) => number} */
const triple = function (value) {
  return value * 3;
};
class Counter {
  /** @type {() => void} */
  add() {
    this.count++;
  }
}
`;
    const getBodies = (compiler: typeof ts) => {
      const bodies: string[] = [];
      const visit = (node: ts.Node): void => {
        if (compiler.isFunctionLike(node) && "body" in node) {
          const body: ts.Node = Object(node.body);
          bodies.push(`${compiler.SyntaxKind[body.kind]} ${body.pos} ${body.end}`);
        }
        compiler.forEachChild(node, visit);
      };
      visit(parse(compiler, "/model/typed.js", source));
      return bodies;
    };
    expect(getBodies(ts)).toHaveLength(3);
    expect(getBodies(ts)).toEqual(getBodies(typescript6));
  });

  it("leaves out the casts that JSDoc writes", () => {
    const source = `const names = ["http"];
export const has = (name) => names.indexOf(/** @type {*} */ (name)) !== -1;
export const first = /** @type {{ y?: number }} */ ([]).y === /** @satisfies {number} */ (1);
export const nested = /** @type {string} */ (/** @type {unknown} */ (names[0]));
/** @satisfies {string[]} */
const checked = names;
`;
    expect(describeTree(ts, "/model/casts.js", source)).toEqual(
      describeTree(typescript6, "/model/casts.js", source),
    );
  });

  it("keeps the casts of a TypeScript file", () => {
    const source = "const value = (1 as number) satisfies number;\nconst other = <number>value;\n";
    expect(describeTree(ts, "/model/casts.ts", source)).toEqual(
      describeTree(typescript6, "/model/casts.ts", source),
    );
  });

  it.each([
    "examples/die-hard/die-hard.ts",
    "examples/two-phase/two-phase.ts",
    "jsx/view.tsx",
    "es-modules/ambient-global-hook.ts",
    "react/components/counter.tsx",
  ])("has the kinds, places and texts that TypeScript 6 gives %s", (name) => {
    const path = join(FIXTURES, name);
    const source = readFileSync(path, "utf8");
    expect(describeTree(ts, path, source)).toEqual(describeTree(typescript6, path, source));
  });
});
