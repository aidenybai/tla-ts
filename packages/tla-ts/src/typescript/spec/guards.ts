import ts from "@typescript/typescript6";
import { COMPARISONS } from "./replaced-builtins";

export interface StepGuard {
  parameter: ts.Identifier;
  set: ts.Expression;
  exits: ts.Expression[];
  skippedExits: ts.Expression[];
}

const isBareReturn = (statement: ts.Statement): boolean =>
  ts.isReturnStatement(statement)
    ? statement.expression === undefined
    : ts.isBlock(statement) &&
      statement.statements.length === 1 &&
      isBareReturn(statement.statements[0]);

const getMembershipCall = (condition: ts.Expression) => {
  if (
    !ts.isPrefixUnaryExpression(condition) ||
    condition.operator !== ts.SyntaxKind.ExclamationToken
  ) {
    return undefined;
  }
  const operand = condition.operand;
  const call = ts.isParenthesizedExpression(operand) ? operand.expression : operand;
  return ts.isCallExpression(call) &&
    ts.isPropertyAccessExpression(call.expression) &&
    call.expression.name.text === "has" &&
    call.arguments.length === 1
    ? { argument: call.arguments[0], set: call.expression.expression }
    : undefined;
};

export const hasIdentifier = (node: ts.Node, names: readonly string[]): boolean =>
  (ts.isIdentifier(node) && names.includes(node.text)) ||
  (ts.forEachChild(node, (child) => hasIdentifier(child, names) || undefined) ?? false);

export const readStepGuards = (body: ts.ConciseBody, parameters: readonly string[]) => {
  const guards: StepGuard[] = [];
  const exits: ts.Expression[] = [];
  const skippedExits: ts.Expression[] = [];
  for (const statement of ts.isBlock(body) ? body.statements : []) {
    if (
      !ts.isIfStatement(statement) ||
      statement.elseStatement !== undefined ||
      !isBareReturn(statement.thenStatement)
    ) {
      break;
    }
    const call = getMembershipCall(statement.expression);
    const unchosen = parameters.filter(
      (parameter) => !guards.some((guard) => guard.parameter.text === parameter),
    );
    if (
      call !== undefined &&
      ts.isIdentifier(call.argument) &&
      unchosen.includes(call.argument.text)
    ) {
      guards.push({
        parameter: call.argument,
        set: call.set,
        exits: [...exits],
        skippedExits: [...skippedExits],
      });
    } else {
      (hasIdentifier(statement.expression, unchosen) ? skippedExits : exits).push(
        statement.expression,
      );
    }
  }
  return guards;
};

export interface MemberTest {
  parameter: ts.Identifier;
  collection: ts.Expression;
  method: "delete" | "equals" | "get" | "has" | "includes";
}

export const readMemberTests = (body: ts.Node, parameters: readonly string[]): MemberTest[] => {
  const tests: MemberTest[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.arguments.length === 1
    ) {
      const argument = node.arguments[0];
      const method = node.expression.name.text;
      if (
        (method === "delete" || method === "get" || method === "has" || method === "includes") &&
        ts.isIdentifier(argument) &&
        parameters.includes(argument.text)
      ) {
        tests.push({ parameter: argument, collection: node.expression.expression, method });
      }
    }
    if (ts.isBinaryExpression(node) && COMPARISONS.has(node.operatorToken.kind)) {
      for (const [side, other] of [
        [node.left, node.right],
        [node.right, node.left],
      ]) {
        if (ts.isIdentifier(side) && parameters.includes(side.text)) {
          tests.push({ parameter: side, collection: other, method: "equals" });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return tests;
};
