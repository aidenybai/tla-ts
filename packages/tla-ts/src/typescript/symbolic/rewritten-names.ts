import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";
import { isInTarget } from "../same/top-level";
import { getOutermostCast, isHelper, isPropertyName } from "./read-state";
import { getKey, isMemberAccess } from "./skipped-writes";

/** Stands for the names of all variables and fields. */
export const ANY_NAME = "";

const MOVING_METHODS = new Set([
  "__defineGetter__",
  "__defineSetter__",
  "assign",
  "construct",
  "defineProperties",
  "defineProperty",
  "set",
  "setPrototypeOf",
]);

export const isMovingName = (name: string) => MOVING_METHODS.has(name);

const getAssigned = (target: ts.Node) => {
  const holder = target.parent;
  if (ts.isPrefixUnaryExpression(holder) || ts.isPostfixUnaryExpression(holder)) return holder;
  return ts.isBinaryExpression(holder) && holder.left === target ? holder.right : undefined;
};

/** Lists the names of the variables and fields that code may give another object. */
export const listRewritten = (files: readonly ts.SourceFile[], checker: ts.TypeChecker) => {
  const names = new Set<string>();
  const isStoringObject = (target: ts.Node) => {
    const value = getAssigned(target);
    return value === undefined || !isPrimitiveType(checker.getTypeAtLocation(skipCasts(value)));
  };
  const visit = (node: ts.Node) => {
    if (isHelper(node)) return;
    const isPlace = isMemberAccess(node) || (ts.isIdentifier(node) && !isPropertyName(node));
    if (isPlace) {
      const target = getOutermostCast(node);
      if (isInTarget(target) && isStoringObject(target)) {
        names.add(ts.isIdentifier(node) ? node.text : (getKey(node) ?? ANY_NAME));
      }
    }
    const isMoving =
      ts.isPropertyAccessExpression(node) &&
      isMovingName(node.name.text) &&
      ts.isIdentifier(node.expression) &&
      ["Object", "Reflect"].includes(node.expression.text);
    if (isMoving) names.add(ANY_NAME);
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);
  return names;
};
