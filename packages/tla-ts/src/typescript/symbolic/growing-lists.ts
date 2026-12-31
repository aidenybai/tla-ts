import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import { getOutermostCast, isPropertyName } from "./read-state";
import { getKey, isMemberAccess } from "./skipped-writes";
import { isPushed } from "./written-only";

const KEEPING_MEMBERS = new Set([
  "at",
  "concat",
  "copyWithin",
  "entries",
  "every",
  "fill",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flat",
  "flatMap",
  "forEach",
  "includes",
  "indexOf",
  "join",
  "keys",
  "lastIndexOf",
  "length",
  "map",
  "push",
  "reduce",
  "reduceRight",
  "reverse",
  "slice",
  "some",
  "sort",
  "toReversed",
  "toSorted",
  "toSpliced",
  "toString",
  "unshift",
  "values",
  "with",
]);

const listPushedBy = (node: ts.Expression) => {
  const call = skipCasts(node);
  if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return [];
  const list = skipCasts(call.expression.expression);
  return call.expression.name.text === "push" && ts.isIdentifier(list) ? [list.text] : [];
};

const listPushedIn = (statements: readonly ts.Statement[]): readonly string[] => {
  const names: string[] = [];
  for (const statement of statements) {
    if (ts.isBlock(statement)) return [...names, ...listPushedIn(statement.statements)];
    if (ts.isTryStatement(statement)) {
      return [...names, ...listPushedIn(statement.tryBlock.statements)];
    }
    if (ts.isExpressionStatement(statement)) names.push(...listPushedBy(statement.expression));
    else if (!ts.isVariableStatement(statement)) return names;
  }
  return names;
};

/** Lists the names of the lists that each run of a function pushes to, with no condition before it. */
export const listPushed = (code: ts.Node) => {
  if (!ts.isFunctionLike(code) || !("body" in code) || code.body === undefined) return [];
  return ts.isBlock(code.body) ? listPushedIn(code.body.statements) : listPushedBy(code.body);
};

/** Lists the names of the lists that a function pushes to anywhere, also in the functions that it holds. */
export const listPushedAnywhere = (code: ts.Node) => {
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && isPushed(node)) names.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(code);
  return names;
};

/** Whether the code only pushes to a list of this name, so that nothing depends on what it holds. */
export const isOnlyPushedTo = (node: ts.Node, name: string): boolean => {
  if (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) {
    return (ts.isVariableDeclaration(node.parent) && node.parent.name === node) || isPushed(node);
  }
  return ts.forEachChild(node, (child) => !isOnlyPushedTo(child, name)) !== true;
};

const isKeeping = (node: ts.Identifier) => {
  const value = getOutermostCast(node);
  const parent = value.parent;
  if (ts.isVariableDeclaration(parent) && parent.name === node) return true;
  if (ts.isForOfStatement(parent) && parent.expression === value) return true;
  return (
    isMemberAccess(parent) &&
    parent.expression === value &&
    (getKey(parent) !== "length" || !isInTarget(getOutermostCast(parent))) &&
    (ts.isElementAccessExpression(parent) || KEEPING_MEMBERS.has(getKey(parent) ?? ""))
  );
};

/** Whether no use of a list's name can make the list shorter. */
export const isNeverShortened = (node: ts.Node, name: string): boolean => {
  if (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) return isKeeping(node);
  return ts.forEachChild(node, (child) => !isNeverShortened(child, name)) !== true;
};
