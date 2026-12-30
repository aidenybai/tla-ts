import ts from "@typescript/typescript6";
import { getBoundNames, isAssignmentTarget } from "../context";

export interface ReachRoot {
  node: ts.Node;
  isSkipped: (node: ts.Node) => boolean;
}

const getTopLevelNames = (file: ts.SourceFile): string[] =>
  file.statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap((declaration) =>
        getBoundNames(declaration.name).map((name) => name.text),
      );
    }
    if (ts.isFunctionDeclaration(statement)) return statement.name?.text ?? [];
    if (ts.isClassDeclaration(statement)) {
      return [statement, ...statement.members].flatMap((node) => node.name?.getText() ?? []);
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

export const getReachedDeclarations = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  files: ReadonlySet<ts.SourceFile>,
  roots: readonly ReachRoot[],
  found: ReadonlySet<ts.Node>,
): ReadonlySet<ts.Node> => {
  const names = new Set([...files].flatMap(getTopLevelNames));
  const reached = new Set(found);
  const pending = [...roots];
  const getDeclarations = (name: ts.Identifier) => {
    const symbol = getSymbol(name);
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
      if (ts.isIdentifier(node) && names.has(node.text) && !isAssignmentTarget(node)) {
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
