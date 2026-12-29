import ts from "@typescript/typescript6";
import { isGlobalType, isObjectType } from "../context";
import { isWritten } from "./lowered-instance";

interface TakenParameter {
  node: ts.ParameterDeclaration;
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

const getCastValue = (node: ts.Node): ts.Node =>
  ts.isNonNullExpression(node.parent) ||
  ts.isParenthesizedExpression(node.parent) ||
  ts.isAsExpression(node.parent)
    ? getCastValue(node.parent)
    : node;

const getReadPath = (value: ts.Node): ts.Node =>
  (ts.isPropertyAccessExpression(value.parent) || ts.isElementAccessExpression(value.parent)) &&
  value.parent.expression === value
    ? getReadPath(getCastValue(value.parent))
    : value;

export const findSharedArguments = (
  parameters: readonly TakenParameter[],
  body: ts.Node,
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
): SharedArgument[] => {
  const implementation =
    ts.isFunctionLike(body.parent) && "body" in body.parent && body.parent.body === body
      ? body.parent
      : undefined;
  const isUsed = (index: number, isFunction: boolean) => {
    const name = implementation?.parameters.at(index)?.name;
    const symbol = name !== undefined && ts.isIdentifier(name) ? getSymbol(name) : undefined;
    if (symbol === undefined) return true;
    const findUse = (node: ts.Node): ts.Node | undefined => {
      if (!ts.isIdentifier(node) || getSymbol(node) !== symbol) {
        return ts.forEachChild(node, findUse);
      }
      const value = getCastValue(node);
      const path = getReadPath(value);
      const isOnlyRead = isFunction
        ? path !== value || (ts.isCallExpression(value.parent) && value.parent.expression === value)
        : !isWritten(path) && !mayBeObject(checker.getTypeAtLocation(path));
      return isOnlyRead ? undefined : node;
    };
    return findUse(body) !== undefined;
  };
  const objects = parameters.flatMap((parameter, index) =>
    parameter.node.dotDotDotToken === undefined &&
    (parameter.type.isUnion() ? parameter.type.types : [parameter.type]).some(isObjectType)
      ? [{ parameter, index }]
      : [],
  );
  if (objects.length < 2) return [];
  const taken = objects.map((entry) => {
    const type = checker.getNonNullableType(entry.parameter.type);
    const isFunction =
      checker.getSignaturesOfType(type, ts.SignatureKind.Call).length > 0 ||
      isGlobalType(checker, type, ["Function"]);
    return { ...entry, isFunction, isUsed: isUsed(entry.index, isFunction) };
  });
  return taken.flatMap((left, position) =>
    taken.slice(position + 1).flatMap((right) => {
      const isShared =
        left.isFunction && right.isFunction
          ? left.isUsed && right.isUsed
          : left.isUsed || right.isUsed;
      if (!isShared) return [];
      if (checker.isTypeAssignableTo(left.parameter.type, right.parameter.type)) {
        return [{ kept: left.index, dropped: right.index }];
      }
      return checker.isTypeAssignableTo(right.parameter.type, left.parameter.type)
        ? [{ kept: right.index, dropped: left.index }]
        : [];
    }),
  );
};
