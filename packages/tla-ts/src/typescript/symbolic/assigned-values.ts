import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import { getOutermostCast, isDeclared } from "./read-state";
import { isVar } from "./skipped-code";
import { getIntegerTerm, Symbolic, type JsValue, type Primitive } from "./values";

const Kind = ts.SyntaxKind;

const KEEPING_ASSIGNMENTS: readonly ts.SyntaxKind[] = [
  Kind.EqualsToken,
  Kind.BarBarEqualsToken,
  Kind.AmpersandAmpersandEqualsToken,
  Kind.QuestionQuestionEqualsToken,
];

type Assignment =
  | { kind: "constants"; constants: readonly Primitive[] }
  | { kind: "step"; amounts: readonly number[] }
  | { kind: "add"; amounts: readonly number[] }
  | { kind: "text" };

/** What a variable can hold, whichever of its assignments run and however often. */
export type AssignedValues =
  | { kind: "constants"; constants: readonly JsValue[] }
  | {
      kind: "counter";
      starts: readonly JsValue[];
      isGrowing: boolean;
      isShrinking: boolean;
    }
  | { kind: "text" };

type FindNames = (name: string) => readonly ts.Identifier[];

const isExpressionName = (node: ts.Identifier) =>
  (ts.isFunctionExpression(node.parent) ||
    ts.isClassExpression(node.parent) ||
    ts.isEnumDeclaration(node.parent)) &&
  node.parent.name === node;

const findConstantValue = (node: ts.Identifier, findNames: FindNames) => {
  const names = findNames(node.text);
  const declared = names.filter((name) => isDeclared(name) || isExpressionName(name));
  const declaration = declared[0]?.parent;
  if (
    declared.length !== 1 ||
    !ts.isVariableDeclaration(declaration) ||
    !ts.isVariableDeclarationList(declaration.parent) ||
    (declaration.parent.flags & ts.NodeFlags.Const) === 0
  ) {
    return undefined;
  }
  const scope = declaration.parent.parent.parent;
  const isVisible = ts.findAncestor(node, (ancestor) => ancestor === scope) !== undefined;
  return isVisible ? declaration.initializer : undefined;
};

const listConstants = (
  value: ts.Expression,
  findNames: FindNames,
): readonly Primitive[] | undefined => {
  const node = skipCasts(value);
  if (ts.isConditionalExpression(node)) {
    const first = listConstants(node.whenTrue, findNames);
    const second = listConstants(node.whenFalse, findNames);
    return first === undefined || second === undefined ? undefined : [...first, ...second];
  }
  if (ts.isNumericLiteral(node)) return [Number(node.text)];
  if (ts.isBigIntLiteral(node)) return [BigInt(node.text.slice(0, -1))];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (node.kind === Kind.TrueKeyword) return [true];
  if (node.kind === Kind.FalseKeyword) return [false];
  if (node.kind === Kind.NullKeyword) return [null];
  if (ts.isIdentifier(node)) {
    if (node.text === "undefined") return [undefined];
    const initializer = findConstantValue(node, findNames);
    return initializer === undefined ? undefined : listConstants(initializer, () => []);
  }
  const isNegative =
    ts.isPrefixUnaryExpression(node) &&
    node.operator === Kind.MinusToken &&
    ts.isNumericLiteral(node.operand) &&
    Number(node.operand.text) > 0;
  return isNegative ? [-Number(node.operand.text)] : undefined;
};

const isInteger = (value: Primitive): value is number => Number.isInteger(value);

const isText = (value: JsValue) =>
  typeof value === "string" || (value instanceof Symbolic && value.type === "string");

const readGiven = (given: ts.Expression, findNames: FindNames): Assignment | undefined => {
  if (ts.isTemplateExpression(skipCasts(given))) return { kind: "text" };
  const constants = listConstants(given, findNames);
  return constants === undefined ? undefined : { kind: "constants", constants };
};

const readAdded = (added: ts.Expression, findNames: FindNames): Assignment => {
  const amounts = listConstants(added, findNames);
  return amounts?.every(isInteger) === true ? { kind: "add", amounts } : { kind: "text" };
};

const readTaken = (taken: ts.Expression, findNames: FindNames): Assignment | undefined => {
  const amounts = listConstants(taken, findNames);
  return amounts?.every(isInteger) === true
    ? { kind: "step", amounts: amounts.map((amount) => -amount) }
    : undefined;
};

const readAssignment = (name: ts.Identifier, findNames: FindNames): Assignment | undefined => {
  const parent = getOutermostCast(name).parent;
  if (ts.isVariableDeclaration(parent)) {
    if (parent.initializer !== undefined) return readGiven(parent.initializer, findNames);
    const isEmpty =
      ts.isVariableDeclarationList(parent.parent) && ts.isVariableStatement(parent.parent.parent);
    return isEmpty ? { kind: "constants", constants: [] } : undefined;
  }
  if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
    return { kind: "step", amounts: [parent.operator === Kind.PlusPlusToken ? 1 : -1] };
  }
  if (!ts.isBinaryExpression(parent) || isInTarget(parent)) return undefined;
  const operator = parent.operatorToken.kind;
  if (operator === Kind.PlusEqualsToken) return readAdded(parent.right, findNames);
  if (operator === Kind.MinusEqualsToken) return readTaken(parent.right, findNames);
  if (!KEEPING_ASSIGNMENTS.includes(operator)) return undefined;
  const given = skipCasts(parent.right);
  if (ts.isBinaryExpression(given)) {
    const first = skipCasts(given.left);
    if (!ts.isIdentifier(first) || first.text !== name.text) return undefined;
    if (given.operatorToken.kind === Kind.PlusToken) return readAdded(given.right, findNames);
    return given.operatorToken.kind === Kind.MinusToken
      ? readTaken(given.right, findNames)
      : undefined;
  }
  return readGiven(given, findNames);
};

/** Gets what a variable can hold once code that isn't followed has run any of its assignments, or nothing where a value isn't known. */
export const getAssignedValues = (
  held: JsValue,
  name: string,
  findNames: FindNames,
): AssignedValues | undefined => {
  const constants = new Set<JsValue>([held]);
  const amounts: number[] = [];
  let isStepping = false;
  let isMakingText = false;
  for (const node of findNames(name)) {
    if (isDeclared(node) ? !isVar(node) : !isInTarget(node)) continue;
    const assignment = readAssignment(node, findNames);
    if (assignment === undefined) return undefined;
    if (assignment.kind === "constants") {
      for (const constant of assignment.constants) constants.add(constant);
    } else if (assignment.kind === "text") isMakingText = true;
    else {
      amounts.push(...assignment.amounts);
      isStepping ||= assignment.kind === "step";
    }
  }
  const starts = [...constants];
  if (!isMakingText && amounts.length === 0) return { kind: "constants", constants: starts };
  if (!isStepping && starts.every(isText)) return { kind: "text" };
  if (isMakingText || starts.some((start) => getIntegerTerm(start) === undefined)) return undefined;
  return {
    kind: "counter",
    starts,
    isGrowing: amounts.some((amount) => amount > 0),
    isShrinking: amounts.some((amount) => amount < 0),
  };
};
