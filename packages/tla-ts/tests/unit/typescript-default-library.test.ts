import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

const libraryReads: string[] = [];
const readFile = ts.sys.readFile;
ts.sys.readFile = (path, encoding) => {
  if (/\/lib\.[^/]*\.d\.ts$/.test(path)) libraryReads.push(path);
  return readFile(path, encoding);
};

const getDeclaringFiles = (type: ts.Type) =>
  new Set(
    type.symbol.declarations?.map((declaration) => {
      const path = declaration.getSourceFile().fileName;
      return path.slice(path.lastIndexOf("/") + 1);
    }),
  );

describe("parse TypeScript's default library for the first program that types code", () => {
  it("reads none of its declaration files to load the compiler and parse a script's file", async () => {
    const program = await import("../../src/typescript/program");
    program.parseFile("/script/log.ts", "console.log([1, 2].length);\n");
    expect(libraryReads).toEqual([]);
  });

  it("reads none of them for a model's program that uses only core globals", async () => {
    const program = await import("../../src/typescript/program");
    const made = program.createProgram(
      "export const seen = new Set<number>();\nif (seen.size > 1) process.exit();\n",
      "/model/seen.ts",
    );
    const statement = made.sourceFile.statements[0];
    if (!ts.isVariableStatement(statement)) throw new Error("expected seen's declaration");
    const name = statement.declarationList.declarations[0].name;
    expect(made.checker.typeToString(made.checker.getTypeAtLocation(name))).toBe("Set<number>");
    expect(getDeclaringFiles(made.checker.getTypeAtLocation(name))).not.toContain(
      "lib.es2015.collection.d.ts",
    );
    expect(libraryReads).toEqual([]);
  });

  it("reads them for a model's program, whose checker types its code", async () => {
    const program = await import("../../src/typescript/program");
    const made = program.createProgram(
      "export const seen = new WeakSet<object>();\n",
      "/model/weak-seen.ts",
    );
    const statement = made.sourceFile.statements[0];
    if (!ts.isVariableStatement(statement)) throw new Error("expected seen's declaration");
    const name = statement.declarationList.declarations[0].name;
    expect(made.checker.typeToString(made.checker.getTypeAtLocation(name))).toBe("WeakSet<object>");
    expect(getDeclaringFiles(made.checker.getTypeAtLocation(name))).toContain(
      "lib.es2015.collection.d.ts",
    );
  });

  it("types a model that imports another file with the full library", async () => {
    const program = await import("../../src/typescript/program");
    const made = program.createProgram(
      `import { limit } from "./limit";
export const report = (value: number) => {
  console.log(value < limit);
};
`,
      "/model/report.ts",
    );
    expect(made.options.noLib).toBeUndefined();
  });

  it("types a JavaScript model with the full library", async () => {
    const program = await import("../../src/typescript/program");
    const made = program.createProgram("export const seen = new Set([1]);\n", "/model/seen.js");
    expect(made.options.noLib).toBeUndefined();
  });
});
