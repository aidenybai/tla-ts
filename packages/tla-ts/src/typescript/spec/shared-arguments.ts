import ts from "@typescript/typescript6";
import { isObjectType } from "../context";
import { isWritten } from "./lowered-instance";

interface TakenParameter {
  node: ts.ParameterDeclaration;
  symbol: ts.Symbol | undefined;
  type: ts.Type;
}

export interface SharedArgument {
  kept: number;
  dropped: number;
}

const mayBeObject = (type: ts.Type): boolean =>
  type.isUnionOrIntersection()
    ? type.types.some(mayBeObject)
    : isObjectType(type) ||
      (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Instantiable)) !== 0;

const getReadPath = (node: ts.Node): ts.Node =>
  (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent)) &&
  node.parent.expression === node
    ? getReadPath(node.parent)
    : node;

export const findSharedArguments = (
  parameters: readonly TakenParameter[],
  body: ts.Node | undefined,
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
): SharedArgument[] => {
  const isOnlyRead = (parameter: TakenParameter) => {
    if (body === undefined || parameter.symbol === undefined) return false;
    const findOtherUse = (node: ts.Node): ts.Node | undefined => {
      if (!ts.isIdentifier(node) || getSymbol(node) !== parameter.symbol) {
        return ts.forEachChild(node, findOtherUse);
      }
      const path = getReadPath(node);
      return isWritten(path) || mayBeObject(checker.getTypeAtLocation(path)) ? node : undefined;
    };
    return findOtherUse(body) === undefined;
  };
  const objects = parameters.flatMap((parameter, index) =>
    parameter.node.dotDotDotToken === undefined &&
    (parameter.type.isUnion() ? parameter.type.types : [parameter.type]).some(isObjectType)
      ? [{ parameter, index }]
      : [],
  );
  if (objects.length < 2) return [];
  const taken = objects.map((taking) => ({ ...taking, isOnlyRead: isOnlyRead(taking.parameter) }));
  return taken.flatMap((left, position) =>
    taken.slice(position + 1).flatMap((right) => {
      if (left.isOnlyRead && right.isOnlyRead) return [];
      if (checker.isTypeAssignableTo(left.parameter.type, right.parameter.type)) {
        return [{ kept: left.index, dropped: right.index }];
      }
      return checker.isTypeAssignableTo(right.parameter.type, left.parameter.type)
        ? [{ kept: right.index, dropped: left.index }]
        : [];
    }),
  );
};
