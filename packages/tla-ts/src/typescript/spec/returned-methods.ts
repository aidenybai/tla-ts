import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { getReturned } from "./react";

const isCreated = (expression: ts.Expression) =>
  ts.isObjectLiteralExpression(expression) ||
  ts.isNewExpression(expression) ||
  ts.isIdentifier(expression);

export const getReturnedMethods = (
  checker: ts.TypeChecker,
  body: ts.ConciseBody,
  returned: ts.Type,
  called: ReadonlySet<ts.Node>,
): string[] => {
  const created = getReturned(body)
    .map(skipCasts)
    .filter(isCreated)
    .map((expression) => checker.getTypeAtLocation(expression));
  const file = body.getSourceFile();
  return [
    ...new Set(
      [...(returned.isUnion() ? returned.types : [returned]), ...created].flatMap((type) =>
        checker
          .getPropertiesOfType(type)
          .filter((property) => {
            const declarations = property.declarations ?? [];
            return (
              !property.name.startsWith("__") &&
              declarations.some((declaration) => declaration.getSourceFile() === file) &&
              !declarations.some(
                (declaration) =>
                  called.has(declaration) ||
                  (ts.getCombinedModifierFlags(declaration) &
                    (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !==
                    0,
              ) &&
              checker
                .getNonNullableType(checker.getTypeOfSymbol(property))
                .getCallSignatures()
                .some((signature) => {
                  const declaration = signature.getDeclaration();
                  return (
                    declaration !== undefined &&
                    !declaration.getSourceFile().isDeclarationFile &&
                    !called.has(declaration)
                  );
                })
            );
          })
          .map((property) => property.name),
      ),
    ),
  ];
};
