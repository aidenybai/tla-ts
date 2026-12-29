import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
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

const findCopies = (body: ts.Node, parameters: readonly string[]) => {
  const names = [...parameters];
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      const original = skipCasts(node.initializer);
      if (ts.isIdentifier(original) && names.includes(original.text)) names.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return names;
};

export interface PassedParameter {
  parameter: ts.Identifier;
  callee: ts.Identifier;
  index: number;
}

export const readPassedParameters = (
  body: ts.Node,
  parameters: readonly string[],
): PassedParameter[] => {
  const names = findCopies(body, parameters);
  const passed: PassedParameter[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = skipCasts(node.expression);
      for (const [index, argument] of node.arguments.entries()) {
        const parameter = skipCasts(argument);
        if (
          ts.isIdentifier(callee) &&
          ts.isIdentifier(parameter) &&
          names.includes(parameter.text)
        ) {
          passed.push({ parameter, callee, index });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return passed;
};

export const readMemberTests = (body: ts.Node, parameters: readonly string[]): MemberTest[] => {
  const names = findCopies(body, parameters);
  const tests: MemberTest[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.arguments.length === 1
    ) {
      const argument = skipCasts(node.arguments[0]);
      const method = node.expression.name.text;
      if (
        (method === "delete" || method === "get" || method === "has" || method === "includes") &&
        ts.isIdentifier(argument) &&
        names.includes(argument.text)
      ) {
        tests.push({ parameter: argument, collection: node.expression.expression, method });
      }
    }
    if (ts.isBinaryExpression(node) && COMPARISONS.has(node.operatorToken.kind)) {
      for (const [side, other] of [
        [node.left, node.right],
        [node.right, node.left],
      ]) {
        const parameter = skipCasts(side);
        if (ts.isIdentifier(parameter) && names.includes(parameter.text)) {
          tests.push({ parameter, collection: other, method: "equals" });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return tests;
};
