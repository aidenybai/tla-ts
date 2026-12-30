import ts from "@typescript/typescript6";
import type { PushedArray, PushingLoop } from "../../evaluate";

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
): Pick<PushingLoop, "arrays" | "iterated"> | undefined => {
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
  if (pushed.size === 0) return undefined;
  const owner = ts.findAncestor(loop, ts.isFunctionLike);
  if (owner === undefined || evalAncestors.has(owner)) return undefined;
  const head = ts.isForOfStatement(loop) ? loop.expression : undefined;
  const unread = new Map(pushed);
  if (head !== undefined && ts.isIdentifier(head)) unread.set(head.text, head);
  const parameters = new Set<string>();
  let hasArguments = false;
  const declared = new Set<string>();
  const dropReadNames = (node: ts.Node, isRunByLoop: boolean) => {
    if (ts.isIdentifier(node)) {
      hasArguments ||= node.text === "arguments";
      if (isRunByLoop && !receivers.has(node)) unread.delete(node.text);
      return;
    }
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)) {
      if (declared.has(node.name.text)) unread.delete(node.name.text);
      declared.add(node.name.text);
      if (ts.isParameter(node)) parameters.add(node.name.text);
    }
    if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) unread.delete(node.name.text);
    const isInside = isRunByLoop || node === loop || (node !== owner && isInnerScope(node));
    ts.forEachChild(node, (child) => dropReadNames(child, child === head ? isRunByLoop : isInside));
  };
  dropReadNames(owner, false);
  if (hasArguments) for (const name of parameters) unread.delete(name);
  const getArray = (node: ts.Node | undefined): PushedArray | undefined =>
    node !== undefined && ts.isIdentifier(node) && unread.has(node.text) && declared.has(node.text)
      ? { name: node.text, slot: getSlot(node) }
      : undefined;
  const arrays = [...pushed.values()].map(getArray).filter((array) => array !== undefined);
  if (arrays.length === 0) return undefined;
  const iterated = getArray(head);
  const isPushed = arrays.some((array) => array.name === iterated?.name);
  return { arrays, iterated: isPushed ? undefined : iterated };
};
