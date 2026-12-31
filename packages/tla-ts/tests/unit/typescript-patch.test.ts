import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { getTypeScriptPath, patchTypeScript, trimLibrary } from "../../scripts/patch-typescript";
import { hasLanguageImport } from "../../src/contracts/desugar";

const patched: typeof ts = createRequire(import.meta.url)("../../dist/typescript/typescript.cjs");
const PROJECT = join(import.meta.dirname, "../fixtures/typescript/imports");
const FILES = globSync(`${PROJECT}/*.ts`)
  .filter((path) => /^(?!.*from "[^.]).*from "\.\//s.test(readFileSync(path, "utf8")))
  .toSorted();
const LIBRARIES = dirname(getTypeScriptPath());
const DOM = trimLibrary(readFileSync(join(LIBRARIES, "lib.dom.d.ts"), "utf8"));
const LIBRARY_OPTIONS = {
  languageVersion: ts.ScriptTarget.ESNext,
  jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
};

const describeProject = (compiler: typeof ts) => {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    types: [],
  };
  const host = compiler.createCompilerHost(options, true);
  host.getDefaultLibFileName = () => join(LIBRARIES, "lib.es5.d.ts");
  host.getDefaultLibLocation = () => LIBRARIES;
  const program = compiler.createProgram(FILES, options, host);
  const checker = program.getTypeChecker();
  const lines: string[] = [];
  const describeNode = (node: ts.Node) => {
    if (compiler.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      const type = checker.typeToString(checker.getTypeAtLocation(node));
      const declared = symbol?.declarations?.map((declaration) => declaration.pos).join();
      lines.push(`${node.pos} ${node.text}: ${type} ${symbol?.flags} ${declared}`);
    }
    compiler.forEachChild(node, describeNode);
  };
  for (const file of program.getSourceFiles().toReversed()) {
    if (file.isDeclarationFile) continue;
    lines.push(file.fileName);
    describeNode(file);
    program.emit(file, (_fileName, text) => lines.push(text));
    for (const diagnostic of program.getSemanticDiagnostics(file)) {
      lines.push(`${diagnostic.start} ${diagnostic.code}`);
    }
  }
  return lines;
};

const describeTree = (text: string) => {
  const file = ts.createSourceFile("lib.d.ts", text, ts.ScriptTarget.ESNext);
  const nodes: string[] = [];
  const describeNode = (node: ts.Node) => {
    nodes.push(
      `${node.kind} ${ts.isIdentifier(node) || ts.isLiteralExpression(node) ? node.text : ""}`,
    );
    ts.forEachChild(node, describeNode);
  };
  describeNode(file);
  return {
    nodes,
    libraries: file.libReferenceDirectives.map((reference) => reference.fileName),
  };
};

const describeDom = (compiler: typeof ts, isReversed: boolean) => {
  const texts = new Map([
    ["dom.d.ts", DOM],
    ["es5.d.ts", trimLibrary(readFileSync(join(LIBRARIES, "lib.es5.d.ts"), "utf8"))],
    [
      "model.ts",
      "interface Window { added: Node }\ninterface Array<T> { addedToo: T }\ndeclare var Element: { added: 1 };\nclass Shown extends HTMLElement {}\nnew Shown().missing;\n",
    ],
  ]);
  const host: ts.CompilerHost = {
    ...compiler.createCompilerHost({}),
    fileExists: (fileName) => texts.has(fileName),
    readFile: (fileName) => texts.get(fileName),
    getSourceFile: (fileName) => {
      const text = texts.get(fileName);
      return text === undefined
        ? undefined
        : compiler.createSourceFile(fileName, text, LIBRARY_OPTIONS);
    },
  };
  const program = compiler.createProgram([...texts.keys()], { noLib: true, types: [] }, host);
  const checker = program.getTypeChecker();
  const names = Array.from(DOM.matchAll(/^interface (\w+)/gm), (match) => match[1]);
  const lines = (isReversed ? names.toReversed() : names).map((name) => {
    const symbol = checker.resolveName(name, undefined, ts.SymbolFlags.Type, false);
    if (symbol === undefined) return `${name} is missing`;
    const type = checker.getDeclaredTypeOfSymbol(symbol);
    const properties = checker.getPropertiesOfType(type).map((property) => property.name);
    return `${name} ${Reflect.get(type, "id")} ${Reflect.get(type, "thisType") === undefined} ${properties.join()}`;
  });
  for (const diagnostic of program.getSemanticDiagnostics(program.getSourceFile("model.ts"))) {
    lines.push(
      `${diagnostic.start} ${compiler.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`,
    );
  }
  return lines;
};

const describeNodes = (compiler: typeof ts, file: ts.SourceFile) => {
  const nodes: string[] = [];
  const describeNode = (node: ts.Node) => {
    nodes.push(`${node.kind} ${node.pos} ${node.end} ${node.flags}`);
    compiler.forEachChild(node, describeNode);
  };
  describeNode(file);
  return nodes;
};

describe("patch TypeScript", () => {
  it("answers as upstream does when the last file of a project is asked first", () => {
    const lines = describeProject(patched);
    expect(lines.length).toBeGreaterThan(500);
    expect(lines).toEqual(describeProject(ts));
  });

  it("stops when upstream's source no longer has the place of a patch", async () => {
    const source = readFileSync(getTypeScriptPath(), "utf8");
    await expect(
      patchTypeScript(source.replace("function canHaveJSDoc(node) {", "function f(node) {"), []),
    ).rejects.toThrow("TypeScript's source has no place for the patch remember-kinds-with-jsdoc");
  });

  it.each(["lib.es5.d.ts", "lib.es2015.core.d.ts", "lib.es2015.symbol.wellknown.d.ts"])(
    "keeps the declarations of %s when it trims the comments",
    (fileName) => {
      const text = readFileSync(join(LIBRARIES, fileName), "utf8");
      const trimmed = trimLibrary(text);
      expect(trimmed.length).toBeLessThan(text.length / 2);
      expect(describeTree(trimmed)).toEqual(describeTree(text));
    },
  );
});

describe("skip the members of a library", () => {
  it("parses them when something reads them, to the nodes that upstream makes", () => {
    const file = patched.createSourceFile("lib.dom.d.ts", DOM, LIBRARY_OPTIONS);
    const upstream = ts.createSourceFile("lib.dom.d.ts", DOM, LIBRARY_OPTIONS);
    expect(Reflect.get(file, "nodeCount")).toBeLessThan(Reflect.get(upstream, "nodeCount") / 4);
    expect(describeNodes(patched, file)).toEqual(describeNodes(ts, upstream));
  });

  it.each([
    ["in the order of the library", false],
    ["in reverse", true],
  ])("answers as upstream does about each interface %s", (_name, isReversed) => {
    const lines = describeDom(patched, isReversed);
    expect(lines.length).toBeGreaterThan(1000);
    expect(lines).toEqual(describeDom(ts, isReversed));
  });

  it("parses all of a declaration file that the build didn't trim", () => {
    const text = "interface Shape {\n  side: {\n}\n}\n";
    const file = patched.createSourceFile("shape.d.ts", text, LIBRARY_OPTIONS);
    expect(describeNodes(patched, file)).toEqual(
      describeNodes(ts, ts.createSourceFile("shape.d.ts", text, LIBRARY_OPTIONS)),
    );
  });
});

describe("find an import of the language", () => {
  it.each([String.raw`"tla"`, String.raw`'tla-ts'`, String.raw`"\u0074la"`, String.raw`"t\x6ca"`])(
    "finds %s",
    (specifier) => {
      expect(hasLanguageImport(`import { TLA } from ${specifier};\n`, "model.tla.ts")).toBe(true);
    },
  );

  it("finds none in a file that only names TLA", () => {
    expect(hasLanguageImport('export const name = "TLA tlaplus";\n', "model.ts")).toBe(false);
  });
});
