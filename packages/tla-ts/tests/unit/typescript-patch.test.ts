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
  const file = ts.createSourceFile("lib.d.ts", text, ts.ScriptTarget.ESNext, false);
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

const listShapeMembers = (compiler: typeof ts, text: string) => {
  const file = compiler.createSourceFile("shape.d.ts", text, LIBRARY_OPTIONS);
  const host: ts.CompilerHost = {
    ...compiler.createCompilerHost({}),
    getSourceFile: (fileName) => (fileName === "shape.d.ts" ? file : undefined),
  };
  const program = compiler.createProgram(["shape.d.ts"], { noLib: true, types: [] }, host);
  const checker = program.getTypeChecker();
  const names: string[] = [];
  const listNames = (node: ts.Node) => {
    if (compiler.isInterfaceDeclaration(node)) {
      const properties = checker.getPropertiesOfType(checker.getTypeAtLocation(node));
      names.push(...properties.map((property) => property.name));
      return;
    }
    compiler.forEachChild(node, listNames);
  };
  listNames(file);
  return names;
};

describe("skip the members of a declaration file", () => {
  it("parses them when something reads them, to the nodes that upstream makes", () => {
    const file = patched.createSourceFile("lib.dom.d.ts", DOM, LIBRARY_OPTIONS);
    const upstream = ts.createSourceFile("lib.dom.d.ts", DOM, LIBRARY_OPTIONS, false);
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

  it.each([
    [
      "a brace in a comment",
      "interface Shape {\n  // }\n  /* } */ side: 1; /**/\n}\nvar next: 1;\n",
    ],
    ["a brace in a string", "interface Shape { \"}\": 1; '{': 2 }\nvar next: 1;\n"],
    ["an escaped quote", 'interface Shape { "\\"}": 1 }\nvar next: 1;\n'],
    ["a template type", "interface Shape { side: `}${string}` }\nvar next: 1;\n"],
    ["an imported type", 'interface Shape { side: import("./side").Side }\n'],
    ["a module", 'declare module "shape" {\n  export interface Shape { side: 1 }\n}\n'],
    ["no closing brace", "interface Shape { side: 1\n"],
  ])("parses %s to the nodes that upstream makes", (_name, text) => {
    const file = patched.createSourceFile("shape.d.ts", text, LIBRARY_OPTIONS);
    const upstream = ts.createSourceFile("shape.d.ts", text, LIBRARY_OPTIONS, false);
    expect(file.flags).toBe(upstream.flags);
    expect(describeNodes(patched, file)).toEqual(describeNodes(ts, upstream));
  });

  it.each([
    ["two interfaces", "interface Shape { b: 1 }\ninterface Shape { a: 1 }\n"],
    [
      "an interface that is parsed at once",
      "interface Shape { b: 1 }\ninterface Shape { a: `${1}` }\ninterface Shape { c: 1 }\n",
    ],
    ["a class", "interface Shape { b: 1 }\ndeclare class Shape { a: 1 }\n"],
    [
      "a class in a module",
      "declare namespace Shapes { export interface Shape { b: 1 } export class Shape { a: 1 } }\n",
    ],
  ])("keeps the order of the members of an interface merged with %s", (_name, text) => {
    expect(listShapeMembers(patched, text)).toEqual(listShapeMembers(ts, text));
  });
});

interface WaitingFileOptions extends ts.CreateSourceFileOptions {
  canWait: boolean;
}

const WAITING_OPTIONS: WaitingFileOptions = {
  languageVersion: ts.ScriptTarget.ESNext,
  setExternalModuleIndicator: (file) => {
    Reflect.set(file, "externalModuleIndicator", file.statements.find(isModuleStatement));
  },
  canWait: true,
};

const isModuleStatement = (statement: ts.Statement) =>
  ts.isImportDeclaration(statement) ||
  ts.isExportDeclaration(statement) ||
  (ts.canHaveModifiers(statement) &&
    statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword));

const createWaitingFile = (text: string, fileName = "model.ts") =>
  patched.createSourceFile(fileName, text, WAITING_OPTIONS, true);

const describeFile = (compiler: typeof ts, file: ts.SourceFile) => ({
  nodes: describeNodes(compiler, file),
  hasParents: file.statements.every((statement) => statement.parent === file),
  errors: Array.from<ts.Diagnostic>(Reflect.get(file, "parseDiagnostics")).map(
    (diagnostic) => `${diagnostic.start} ${diagnostic.code} ${diagnostic.file === file}`,
  ),
  names: Array.from<string>(Reflect.get(file, "identifiers").keys()),
  counts: [Reflect.get(file, "nodeCount"), Reflect.get(file, "identifierCount")],
  indicator: Reflect.get(file, "externalModuleIndicator")?.pos,
  end: file.endOfFileToken.end,
});

describe("parse only the imports of a module", () => {
  it.each([
    [
      "a body after its imports",
      'import { a } from "./a";\nexport * from "./b";\nexport const c = a;\n',
    ],
    ["an error after its imports", 'import { a } from "./a";\nconst = a;\n'],
    ["an await after its imports", 'import { a } from "./a";\nexport const b = await (a);\n'],
    ["an await in its first export", "export const b = await (1);\nexport const c = b;\n"],
    [
      "no imports",
      "interface Shape { side: 1 }\nexport const shape: Shape = { side: 1 };\nlet d = 1;\n",
    ],
    ["a name that starts with import", 'import { a } from "./a";\nconst importName = a;\n'],
    ["an import in a string", 'import { a } from "./a";\nconst b = "import(c)" + a;\n'],
    ["an import in a comment", 'import { a } from "./a";\n// import "./c";\nconst b = a;\n'],
    [
      "an import in a regular expression",
      'import { a } from "./a";\nconst b = /["`]import(c)/ ?? a;\n',
    ],
    [
      "an import in a template",
      'import { a } from "./a";\nconst b = `import "${{ a }}" import "c"`;\n',
    ],
    [
      "an import in a string after a division",
      'import "./a";\nconst b = (1) / 2 + "import(c)" / 3;\n',
    ],
  ])("waits with %s, then gives the nodes that upstream makes", (_name, text) => {
    const file = createWaitingFile(text);
    expect(Reflect.get(file, "unread")).toBeDefined();
    const upstream = ts.createSourceFile("model.ts", text, WAITING_OPTIONS, true);
    expect(describeFile(patched, file)).toEqual(describeFile(ts, upstream));
    expect(Reflect.get(file, "unread")).toBeUndefined();
  });

  it("keeps the imports that it gave before something read the rest", () => {
    const file = createWaitingFile('import { a } from "./a";\nexport const b = a;\n');
    const given: ts.NodeArray<ts.Statement> = Reflect.get(Reflect.get(file, "unread"), "imports");
    expect(file.statements[0]).toBe(given[0]);
    expect(file.statements).toHaveLength(2);
  });

  it.each([
    ["a late import", 'import "./a";\nlet b = 1;\nimport "./c";\n'],
    ["a late re-export", 'import "./a";\nlet b = 1;\nexport { c } from "./c";\n'],
    ["a late import equals", 'import "./a";\nlet b = 1;\nimport c = require("./c");\n'],
    ["a late default import", 'import "./a";\nlet b = 1;\nimport c from "./c";\n'],
    ["a late import after a comment", 'import "./a";\nlet b = 1;\nimport/**/c from "./c";\n'],
    [
      "a late import after a next line character",
      'import "./a";\nlet b = 1;\nimport\u0085c from "./c";\n',
    ],
    ["a dynamic import", 'import "./a";\nvoid import("./c");\n'],
    ["an import type", 'import "./a";\nlet b: import("./c").C;\n'],
    ["import.meta", 'import "./a";\nimport.meta.url;\n'],
    ["an augmentation", 'import "./a";\ndeclare module "./c" {}\n'],
    ["a global augmentation", 'import "./a";\ndeclare global {}\n'],
    ["an escaped keyword", 'import "./a";\n\\u0069mport "./c";\n'],
    ["an import in a template", 'import "./a";\nconst b = `${`}`}${import("./c")}`;\n'],
    [
      "an import after a regular expression",
      'import "./a";\nconst b = /[`"/]/;\nvoid import("./c");\n',
    ],
    [
      "an import between divisions",
      'import "./a";\nlet b = 1 / 2, c = import("./c"), d = 3 / 4;\n',
    ],
    ["an import after an if", 'import "./a";\nif (1) /"/.test("import(");\nvoid import("./c");\n'],
    [
      "an import after a type",
      'import "./a";\ntype B = 1\n/"/.test("import(");\nvoid import("./c");\n',
    ],
    [
      "an import after a constant",
      'import "./a";\nlet b = 1 as const / 2, c = import("./c"), d = 1 / 2;\n',
    ],
    ["an import after a block", 'import "./a";\n{}\n/"/.test("import(");\nvoid import("./c");\n'],
    [
      "an import that follows an export in a comment",
      'import "./a";\nlet c = 1;\n// export {\nimport { b } from "./b";\n',
    ],
    ["an error in its imports", 'import { from "./a";\n'],
    ["no import and no export", "let b = 1;\n"],
  ])("parses a module with %s at once", (_name, text) => {
    expect(Reflect.get(createWaitingFile(text), "unread")).toBeUndefined();
  });

  it("parses a declaration file and a JavaScript file at once", () => {
    const text = 'import "./a";\nexport const b = 1;\n';
    expect(Reflect.get(createWaitingFile(text, "model.d.ts"), "unread")).toBeUndefined();
    expect(Reflect.get(createWaitingFile(text, "model.js"), "unread")).toBeUndefined();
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
