import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";
import { isOfProgram } from "./builtin-uses";
import { getOutermostCast, isHelper } from "./read-state";
import { isMemberAccess } from "./skipped-writes";

const getRoot = (node: ts.Expression): ts.Expression => {
  const root = skipCasts(node);
  return isMemberAccess(root) || ts.isCallExpression(root) || ts.isAwaitExpression(root)
    ? getRoot(root.expression)
    : root;
};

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

/** Creates a check whether an expression is a number, a boolean or a string by its type. It holds for no expression once the program gives a value without a type to a place of such a type. */
export const createPrimitiveCheck = (files: readonly ts.SourceFile[], checker: ts.TypeChecker) => {
  const isPrimitive = (type: ts.Type | undefined) => type !== undefined && isPrimitiveType(type);

  const isMistyped = (node: ts.Node): boolean => {
    if (isHelper(node)) return false;
    const isUntyped =
      ts.isExpression(node) &&
      skipCasts(node) === node &&
      (checker.getTypeAtLocation(node).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
    if (isUntyped) {
      const outermost = getOutermostCast(node);
      const isTyped =
        ts.isExpression(outermost) &&
        (isPrimitive(checker.getTypeAtLocation(outermost)) ||
          isPrimitive(checker.getContextualType(outermost)));
      if (isTyped && isOfProgram(getRoot(node), checker)) return true;
    }
    return ts.forEachChild(node, isMistyped) === true;
  };

  let isAnyMistyped: boolean | undefined;
  return (node: ts.Expression) => {
    isAnyMistyped ??= files.some(isMistyped);
    return !isAnyMistyped && isPrimitive(checker.getTypeAtLocation(node));
  };
};
