import ts from "@typescript/typescript6";
import { isAssignment, isUpdate } from "../../contracts/subject";

export const getWrittenTarget = (node: ts.Node) => {
  if (ts.isDeleteExpression(node)) return node.expression;
  if (isUpdate(node)) return node.operand;
  return isAssignment(node) ? node.left : undefined;
};

const isCast = (
  node: ts.Node,
): node is
  | ts.AsExpression
  | ts.SatisfiesExpression
  | ts.NonNullExpression
  | ts.ParenthesizedExpression =>
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isParenthesizedExpression(node);

export const withoutCasts = (node: ts.Expression): ts.Expression =>
  isCast(node) ? withoutCasts(node.expression) : node;

export const getOutermostCast = (node: ts.Node): ts.Node =>
  isCast(node.parent) ? getOutermostCast(node.parent) : node;

export const isInWrittenTarget = (node: ts.Node) =>
  ts.findAncestor(
    node,
    (outer) =>
      outer.parent !== undefined &&
      (getWrittenTarget(outer.parent) === outer ||
        ((ts.isForOfStatement(outer.parent) || ts.isForInStatement(outer.parent)) &&
          outer.parent.initializer === outer)),
  ) !== undefined;
