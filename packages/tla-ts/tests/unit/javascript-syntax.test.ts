import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { isSourceImport, readJavaScript } from "../../src/typescript/spec/javascript-syntax";

const FILE = "module.mjs";

const parse = (text: string) => {
  const sourceFile = ts.createSourceFile(
    FILE,
    text,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.JS,
  );
  const host = ts.createCompilerHost({});
  const program = ts.createProgram(
    [FILE],
    { allowJs: true, noLib: true, noResolve: true },
    {
      ...host,
      getSourceFile: (name) => (name === FILE ? sourceFile : undefined),
    },
  );
  return { sourceFile, errors: program.getSyntacticDiagnostics(sourceFile) };
};

const readImport = (text: string) => {
  const sourceFile = readJavaScript(parse(text), { isScript: false }, parse);
  const statement = sourceFile?.statements[0];
  return statement !== undefined && ts.isImportDeclaration(statement)
    ? {
        isSource: isSourceImport(statement.importClause),
        name: statement.importClause?.name?.text,
        text: sourceFile?.text,
      }
    : undefined;
};

describe("source phase imports", () => {
  it.each([
    { text: 'import source module from "./a.wasm";', name: "module" },
    { text: 'import source from from "./a.wasm";', name: "from" },
    { text: 'import source source from "./a.wasm";', name: "source" },
    { text: 'import\n  source\n  module\n  from "./a.wasm";', name: "module" },
  ])("reads $text", (source) => {
    expect(readImport(source.text)).toEqual({ isSource: true, ...source });
  });

  it("reads a default import named source", () => {
    expect(readImport('import source from "./a.js";')).toMatchObject({
      isSource: false,
      name: "source",
    });
  });

  it.each(['import source * as module from "./a.wasm";', 'import source { a } from "./a.wasm";'])(
    "rejects %s",
    (text) => {
      expect(readImport(text)).toBeUndefined();
    },
  );
});
