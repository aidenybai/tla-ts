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

  it.each([
    "tag`\\x0`;",
    "tag`\\x0${1}\\u{`;",
    "`\\8`;",
    "`\\u{110000}`;",
    "/\udc38/u;",
    "`\ud83d`; é; 'x\\udc38';",
    "'\\ud83d\udc38\ud83d';",
    "\udc38; 'a' +",
    "const size = await ['\udc38'];",
  ])("reads %j and its errors as TypeScript 6 does", (source) => {
    const describeFile = (compiler: typeof ts) => {
      const file = parse(compiler, "/model/escapes.ts", source);
      const errors: ts.Diagnostic[] = Reflect.get(file, "parseDiagnostics");
      return {
        strings: getStrings(compiler, source),
        tree: describeTree(compiler, "/model/escapes.ts", source),
        errors: errors.map((error) => [error.start, error.code, error.file === file]),
      };
    };
    expect(describeFile(ts)).toEqual(describeFile(typescript6));
  });

  it("refuses half of a surrogate pair next to the characters that stand for it", () => {
    expect(() => getStrings(ts, "'\ud83d\\ue001'")).toThrow(
      "tla-ts can't read code that has both half of a surrogate pair and a character from U+E000 to U+E7FF",
    );
  });

  it("refuses to check the types of code that has half of a surrogate pair", () => {
    const file = parse(ts, "/model/half.ts", "export const half = '\ud83d';");
    expect(() =>
      ts.createProgram({
        rootNames: [file.fileName],
        options: { noLib: true, types: [] },
        host: {
          ...ts.createCompilerHost({}),
          getSourceFile: (name) => (name === file.fileName ? file : undefined),
        },
      }),
    ).toThrow("tla-ts can't check the types of /model/half.ts, which has half of a surrogate pair");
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

  it("reads the dotted name that an interface extends as TypeScript 6 does", () => {
    const source =
      "interface Point extends geometry.shapes.Dot<geometry.Unit>, Named, geometry.Sized {}\n";
    const describeAccesses = (compiler: typeof ts) => {
      const accesses: string[] = [];
      const visit = (node: ts.Node): void => {
        if (compiler.isPropertyAccessExpression(node)) {
          accesses.push(`${node.expression.getText()} ${node.name.text}`);
        }
        compiler.forEachChild(node, visit);
      };
      visit(parse(compiler, "/model/point.ts", source));
      return { accesses, tree: describeTree(compiler, "/model/point.ts", source) };
    };
    expect(describeAccesses(ts)).toEqual(describeAccesses(typescript6));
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

it.each([
  ["TypeScript 6", typescript6],
  ["tsrs", ts],
] as const)("takes another name and text for a parsed file in %s", (_name, compiler) => {
  const file = compiler.createSourceFile(
    "/model/names.js",
    "$$$$$$ = 1; //-",
    compiler.ScriptTarget.ESNext,
    true,
  );
  const names: ts.Identifier[] = [];
  const visit = (node: ts.Node) => {
    if (compiler.isIdentifier(node)) names.push(node);
    compiler.forEachChild(node, visit);
  };
  visit(file);
  Object.assign(names[0], { escapedText: compiler.escapeLeadingUnderscores("__name") });
  Object.assign(file, { text: "__name = 1; <!-" });
  expect(names[0].text).toBe("__name");
  expect(names[0].escapedText).toBe("___name");
  expect(file.text).toBe("__name = 1; <!-");
});

describe("a file that says it is a module only by its options", () => {
  const MODULE_SOURCES = [
    "if (await []) {}\n",
    "for (const value of await /1/) {}\n",
    "const view = await (<p />);\n",
    "const view = <p />;\n",
    "const size = 1;\n",
    "if (await []) {}\nexport {};\n",
  ];
  const readFile = (
    compiler: typeof ts,
    path: string,
    source: string,
    given: ts.CompilerOptions,
    isReadByHost = false,
  ) => {
    const files: ts.SourceFile[] = [];
    const program = compiler.createProgram({
      rootNames: [path],
      options: { ...given, allowJs: true, noLib: true, types: [] },
      host: {
        ...compiler.createCompilerHost({}),
        getSourceFile: (name, options) => {
          if (name !== path) return undefined;
          const file = compiler.createSourceFile(name, source, options, true);
          if (isReadByHost) compiler.forEachChild(file, () => undefined);
          files.push(file);
          return file;
        },
        fileExists: (name) => name === path,
        readFile: () => undefined,
      },
    });
    program.getTypeChecker();
    const kinds: string[] = [];
    const visit = (node: ts.Node) => {
      kinds.push(`${compiler.SyntaxKind[node.kind]} ${node.pos} ${node.end}`);
      compiler.forEachChild(node, visit);
    };
    visit(files[0]);
    return { isModule: compiler.isExternalModule(files[0]), kinds };
  };

  it.each([
    ["force", "/model/model.jsx", { moduleDetection: ts.ModuleDetectionKind.Force }],
    ["legacy", "/model/model.jsx", { moduleDetection: ts.ModuleDetectionKind.Legacy }],
    ["auto", "/model/model.jsx", {}],
    ["the JSX runtime", "/model/model.jsx", { jsx: ts.JsxEmit.ReactJSX }],
    ["an .mjs extension", "/model/model.mjs", {}],
    ["Node's formats", "/model/model.js", { module: ts.ModuleKind.NodeNext }],
  ] as const)("reads as TypeScript 6 reads it with %s", (_name, path, options) => {
    for (const source of MODULE_SOURCES) {
      expect(readFile(ts, path, source, options)).toEqual(
        readFile(typescript6, path, source, options),
      );
    }
  });

  it("reads as TypeScript 6 reads it while the host still gives the file", () => {
    const options = { moduleDetection: ts.ModuleDetectionKind.Force };
    for (const source of MODULE_SOURCES) {
      expect(readFile(ts, "/model/model.jsx", source, options, true)).toEqual(
        readFile(typescript6, "/model/model.jsx", source, options, true),
      );
    }
  });
});
