import ts from "@typescript/typescript6";
import { isAssignment, isUpdate } from "../../contracts/subject";
import { skipCasts } from "../context";

export const getWrittenTarget = (node: ts.Node) => {
  if (ts.isDeleteExpression(node)) return node.expression;
  if (isUpdate(node)) return node.operand;
  return isAssignment(node) ? node.left : undefined;
};

export const getOutermostCast = (node: ts.Node): ts.Node =>
  ts.isExpression(node.parent) && skipCasts(node.parent) !== node.parent
    ? getOutermostCast(node.parent)
    : node;

export const isInWrittenTarget = (node: ts.Node) =>
  ts.findAncestor(
    node,
    (outer) =>
      outer.parent !== undefined &&
      (getWrittenTarget(outer.parent) === outer ||
        ((ts.isForOfStatement(outer.parent) || ts.isForInStatement(outer.parent)) &&
          outer.parent.initializer === outer)),
  ) !== undefined;
