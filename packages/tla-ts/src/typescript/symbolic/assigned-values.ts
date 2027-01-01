import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import { getOutermostCast, isDeclared } from "./read-state";
import type { Primitive } from "./values";

const Kind = ts.SyntaxKind;

const KEEPING_ASSIGNMENTS: readonly ts.SyntaxKind[] = [
  Kind.EqualsToken,
  Kind.BarBarEqualsToken,
  Kind.AmpersandAmpersandEqualsToken,
  Kind.QuestionQuestionEqualsToken,
];

type Assignment =
  | { kind: "constants"; constants: readonly Primitive[] }
  /** Changes a number by one of the amounts, whose sign the operator already has. */
  | { kind: "step"; amounts: readonly number[] }
  /** Adds one of the amounts to a number, or its text to a text. */
  | { kind: "add"; amounts: readonly number[] }
  /** Gives a text where the variable held one. */
  | { kind: "text" };

/** What a variable can hold, whichever of its assignments run and however often. */
export type AssignedValues =
  | { kind: "constants"; constants: readonly Primitive[] }
  | {
      kind: "counter";
      starts: readonly Primitive[];
      isGrowing: boolean;
      isShrinking: boolean;
    }
  | { kind: "text" };

const listConstants = (value: ts.Expression): readonly Primitive[] | undefined => {
  const node = skipCasts(value);
  if (ts.isConditionalExpression(node)) {
    const first = listConstants(node.whenTrue);
    const second = listConstants(node.whenFalse);
    return first === undefined || second === undefined ? undefined : [...first, ...second];
  }
  if (ts.isNumericLiteral(node)) return [Number(node.text)];
  if (ts.isBigIntLiteral(node)) return [BigInt(node.text.slice(0, -1))];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (node.kind === Kind.TrueKeyword) return [true];
  if (node.kind === Kind.FalseKeyword) return [false];
  if (node.kind === Kind.NullKeyword) return [null];
  if (ts.isIdentifier(node) && node.text === "undefined") return [undefined];
  const isNegative =
    ts.isPrefixUnaryExpression(node) &&
    node.operator === Kind.MinusToken &&
    ts.isNumericLiteral(node.operand) &&
    Number(node.operand.text) > 0;
  return isNegative ? [-Number(node.operand.text)] : undefined;
};

const isInteger = (value: Primitive): value is number => Number.isInteger(value);

const readGiven = (given: ts.Expression): Assignment | undefined => {
  if (ts.isTemplateExpression(skipCasts(given))) return { kind: "text" };
  const constants = listConstants(given);
  return constants === undefined ? undefined : { kind: "constants", constants };
};

const readAdded = (added: ts.Expression): Assignment => {
  const amounts = listConstants(added);
  return amounts?.every(isInteger) === true ? { kind: "add", amounts } : { kind: "text" };
};

const readTaken = (taken: ts.Expression): Assignment | undefined => {
  const amounts = listConstants(taken);
  return amounts?.every(isInteger) === true
    ? { kind: "step", amounts: amounts.map((amount) => -amount) }
    : undefined;
};

const readAssignment = (name: ts.Identifier): Assignment | undefined => {
  const parent = getOutermostCast(name).parent;
  if (ts.isVariableDeclaration(parent)) {
    if (parent.initializer !== undefined) return readGiven(parent.initializer);
    const isEmpty =
      ts.isVariableDeclarationList(parent.parent) && ts.isVariableStatement(parent.parent.parent);
    return isEmpty ? { kind: "constants", constants: [undefined] } : undefined;
  }
  if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
    return { kind: "step", amounts: [parent.operator === Kind.PlusPlusToken ? 1 : -1] };
  }
  if (!ts.isBinaryExpression(parent) || isInTarget(parent)) return undefined;
  const operator = parent.operatorToken.kind;
  if (operator === Kind.PlusEqualsToken) return readAdded(parent.right);
  if (operator === Kind.MinusEqualsToken) return readTaken(parent.right);
  if (!KEEPING_ASSIGNMENTS.includes(operator)) return undefined;
  const given = skipCasts(parent.right);
  if (ts.isBinaryExpression(given)) {
    const first = skipCasts(given.left);
    if (!ts.isIdentifier(first) || first.text !== name.text) return undefined;
    if (given.operatorToken.kind === Kind.PlusToken) return readAdded(given.right);
    return given.operatorToken.kind === Kind.MinusToken ? readTaken(given.right) : undefined;
  }
  return readGiven(given);
};

/** Gets what a variable can hold by all its names in the program, or nothing where a value isn't known. */
export const getAssignedValues = (names: readonly ts.Identifier[]): AssignedValues | undefined => {
  const constants = new Set<Primitive>();
  const amounts: number[] = [];
  let isStepping = false;
  let isMakingText = false;
  for (const name of names) {
    if (!isDeclared(name) && !isInTarget(name)) continue;
    const assignment = readAssignment(name);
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
  if (!isStepping && starts.every((start) => typeof start === "string")) return { kind: "text" };
  if (isMakingText || !starts.every(isInteger)) return undefined;
  return {
    kind: "counter",
    starts,
    isGrowing: amounts.some((amount) => amount > 0),
    isShrinking: amounts.some((amount) => amount < 0),
  };
};
