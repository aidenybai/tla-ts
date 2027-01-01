import ts from "@typescript/typescript6";
import type { PushedArray } from "../../evaluate";

const getPushedIdentifier = (node: ts.Node) => {
  if (!ts.isExpressionStatement(node) || !ts.isCallExpression(node.expression)) return undefined;
  const callee = node.expression.expression;
  return node.expression.questionDotToken === undefined &&
    ts.isPropertyAccessExpression(callee) &&
    callee.questionDotToken === undefined &&
    ts.isIdentifier(callee.expression) &&
    callee.name.text === "push"
    ? callee.expression
    : undefined;
};

const isInnerScope = (node: ts.Node) => ts.isFunctionLike(node) || ts.isClassLike(node);

export const getPushedArrays = (
  loop: ts.IterationStatement,
  evalAncestors: ReadonlySet<ts.Node>,
  getSlot: (node: ts.Identifier) => number | undefined,
): PushedArray[] => {
  const pushed = new Map<string, ts.Identifier>();
  const receivers = new Set<ts.Node>();
  const collectPushes = (node: ts.Node) => {
    if (isInnerScope(node)) return;
    const receiver = getPushedIdentifier(node);
    if (receiver !== undefined) {
      pushed.set(receiver.text, receiver);
      receivers.add(receiver);
    }
    ts.forEachChild(node, collectPushes);
  };
  collectPushes(loop);
  if (pushed.size === 0) return [];
  const owner = ts.findAncestor(loop, ts.isFunctionLike);
  if (owner === undefined || evalAncestors.has(owner)) return [];
  const declared = new Set<string>();
  const dropReadNames = (node: ts.Node, options: { isRunByLoop: boolean }) => {
    if (ts.isIdentifier(node)) {
      if (options.isRunByLoop && !receivers.has(node)) pushed.delete(node.text);
      return;
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      if (declared.has(node.name.text)) pushed.delete(node.name.text);
      declared.add(node.name.text);
    }
    if ((ts.isBindingElement(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)) {
      pushed.delete(node.name.text);
    }
    const isInside = options.isRunByLoop || node === loop || (node !== owner && isInnerScope(node));
    ts.forEachChild(node, (child) => dropReadNames(child, { isRunByLoop: isInside }));
  };
  dropReadNames(owner, { isRunByLoop: false });
  return [...pushed.values()]
    .filter((receiver) => declared.has(receiver.text))
    .map((receiver) => ({ name: receiver.text, slot: getSlot(receiver) }));
};
