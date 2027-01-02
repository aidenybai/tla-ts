import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { COMPARISONS } from "./replaced-builtins";

export interface StepGuard {
  parameter: ts.Identifier;
  set: ts.Expression;
  exits: ts.Expression[];
  skippedExits: ts.Expression[];
}

const isBareReturn = (statement: ts.Statement): boolean => {
  let current = statement;
  for (;;) {
    if (ts.isReturnStatement(current)) return current.expression === undefined;
    if (!(ts.isBlock(current) && current.statements.length === 1)) return false;
    current = current.statements[0];
  }
};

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

export interface Lookup {
  value: ts.Expression;
  collection: ts.Expression;
  method: "delete" | "equals" | "get" | "has" | "includes";
}

export interface MemberTest extends Lookup {
  parameter: ts.Identifier;
}

export const readLookups = (node: ts.Node): Lookup[] => {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.arguments.length === 1
  ) {
    const method = node.expression.name.text;
    return method === "delete" || method === "get" || method === "has" || method === "includes"
      ? [{ value: skipCasts(node.arguments[0]), collection: node.expression.expression, method }]
      : [];
  }
  return ts.isBinaryExpression(node) && COMPARISONS.has(node.operatorToken.kind)
    ? [
        { value: skipCasts(node.left), collection: node.right, method: "equals" },
        { value: skipCasts(node.right), collection: node.left, method: "equals" },
      ]
    : [];
};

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
    for (const lookup of readLookups(node)) {
      if (ts.isIdentifier(lookup.value) && names.includes(lookup.value.text)) {
        tests.push({ ...lookup, parameter: lookup.value });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return tests;
};
