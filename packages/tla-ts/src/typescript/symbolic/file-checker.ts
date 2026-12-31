import type ts from "@typescript/typescript6";

/** Gives nodes outside the program's files, such as those of a CommonJS module, no symbol and the type any. TypeScript throws for a `this` there. */
export const createFileChecker = (
  checker: ts.TypeChecker,
  files: ReadonlySet<ts.SourceFile>,
): ts.TypeChecker => ({
  ...checker,
  getTypeAtLocation: (node) =>
    files.has(node.getSourceFile()) ? checker.getTypeAtLocation(node) : checker.getAnyType(),
  getSymbolAtLocation: (node) =>
    files.has(node.getSourceFile()) ? checker.getSymbolAtLocation(node) : undefined,
});
