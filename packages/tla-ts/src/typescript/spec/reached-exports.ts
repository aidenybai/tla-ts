import ts from "@typescript/typescript6";
import { getBoundNames, isAssignmentTarget } from "../context";

export interface ReachRoot {
  node: ts.Node;
  isSkipped: (node: ts.Node) => boolean;
}

export const getTopLevelNames = (file: ts.SourceFile): string[] =>
  file.statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap((declaration) =>
        getBoundNames(declaration.name).map((name) => name.text),
      );
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      return statement.name?.text ?? [];
    }
    if (ts.isExportAssignment(statement)) return ["default"];
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      return clause !== undefined && ts.isNamedExports(clause)
        ? clause.elements.map((element) => element.name.text)
        : [];
    }
    if (!ts.isImportDeclaration(statement)) return [];
    const bindings = statement.importClause?.namedBindings;
    return [
      ...(statement.importClause?.name === undefined ? [] : [statement.importClause.name.text]),
      ...(bindings !== undefined && ts.isNamedImports(bindings)
        ? bindings.elements.map((element) => element.name.text)
        : []),
    ];
  });

const isUsedName = (node: ts.Node): node is ts.Identifier | ts.StringLiteralLike =>
  ts.isStringLiteralLike(node)
    ? ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node
    : ts.isIdentifier(node) && !isAssignmentTarget(node);

export const getReachedDeclarations = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  files: ReadonlySet<ts.SourceFile>,
  names: ReadonlySet<string>,
  roots: readonly ReachRoot[],
  found: ReadonlySet<ts.Node>,
): ReadonlySet<ts.Node> => {
  const reached = new Set(found);
  const pending = [...roots];
  const getDeclarations = (name: ts.Identifier | ts.StringLiteralLike) => {
    const element = name.parent;
    const symbol =
      ts.isBindingElement(element) &&
      ts.isObjectBindingPattern(element.parent) &&
      element.name === name &&
      element.propertyName === undefined
        ? checker.getPropertyOfType(checker.getTypeAtLocation(element.parent), name.text)
        : getSymbol(name);
    return (
      (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
        ? checker.getAliasedSymbol(symbol)
        : symbol
      )?.declarations ?? []
    );
  };
  for (let root = pending.pop(); root !== undefined; root = pending.pop()) {
    const isSkipped = root.isSkipped;
    const visit = (node: ts.Node): void => {
      if (isSkipped(node) || ts.isTypeNode(node)) return;
      if (isUsedName(node) && names.has(node.text)) {
        for (const declaration of getDeclarations(node)) {
          if (
            declaration === node.parent ||
            reached.has(declaration) ||
            !files.has(declaration.getSourceFile())
          ) {
            continue;
          }
          reached.add(declaration);
          pending.push({
            node: ts.isBindingElement(declaration)
              ? ts.walkUpBindingElementsAndPatterns(declaration)
              : declaration,
            isSkipped: () => false,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(root.node);
  }
  return reached;
};
