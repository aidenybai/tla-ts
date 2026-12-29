import ts from "@typescript/typescript6";
import { isPrimitiveType } from "./proof-domains";
import { HELPER_PREFIX } from "./symbolic/read-state";

/** Finds a value whose TypeScript type may not describe it, so that an object may look like a number. */
export const findMistypedValue = (
  checker: ts.TypeChecker,
  files: readonly ts.SourceFile[],
): ts.Node | undefined => {
  const isMistyped = (node: ts.Expression) => {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(node));
    if ((type.flags & ts.TypeFlags.Any) !== 0) return true;
    const expected = checker.getContextualType(node);
    return (
      expected !== undefined &&
      (expected.flags & ts.TypeFlags.TypeParameter) === 0 &&
      !(isPrimitiveType(type) && isPrimitiveType(checker.getNonNullableType(expected))) &&
      !checker.isTypeAssignableTo(type, expected)
    );
  };

  const findPredicate = (node: ts.Node): ts.Node | undefined =>
    ts.isTypePredicateNode(node) ? node : ts.forEachChild(node, findPredicate);

  const find = (node: ts.Node): ts.Node | undefined => {
    if (ts.isTypePredicateNode(node)) return node;
    if (ts.isFunctionDeclaration(node) && node.name?.text.startsWith(HELPER_PREFIX))
      return undefined;
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text.startsWith(HELPER_PREFIX)
    ) {
      return undefined;
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return undefined;
    if (ts.isTypeNode(node)) return ts.forEachChild(node, findPredicate);
    if (ts.isLabeledStatement(node)) return find(node.statement);
    if (ts.isBreakOrContinueStatement(node)) return undefined;
    return ts.isExpression(node) && isMistyped(node) ? node : ts.forEachChild(node, find);
  };

  for (const file of files) {
    const found = ts.forEachChild(file, find);
    if (found !== undefined) return found;
  }
  return undefined;
};
