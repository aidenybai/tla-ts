import type { Expression, OperatorDefinition } from "../../ast";
import type { Value } from "../../values";
import { applyOperators, mapExpression } from "./proof-expressions";
import { printOperator } from "./proof-recursion";
import type { Unfolding } from "./proof-slice";

/** What a recursive operator of many cases is where its arguments choose one of them. */
export interface Arm {
  /** The indices of the arguments that the arm still takes. */
  kept: readonly number[];
  /** The operator that is the case, and the lemma that the operator's body equals it. */
  body: string;
  lemma: string;
  /** The operator whose truth shows that the recursion finishes, with the lemma that says so. */
  premise: string | undefined;
  enter: string | undefined;
  definitions: readonly string[];
  proofs: readonly string[];
}

const ARM_LIMIT = 8;
const LOCATION = { line: 0, column: 0 };

const createTruth = (isTrue: boolean): Expression => ({
  kind: "Identifier",
  name: isTrue ? "TRUE" : "FALSE",
  location: LOCATION,
});

const getTruth = (expression: Expression) => {
  if (expression.kind !== "Identifier") return undefined;
  return expression.name === "TRUE" ? true : expression.name === "FALSE" ? false : undefined;
};

const compare = (expression: Extract<Expression, { kind: "Apply" }>) => {
  const [left, right] = expression.args;
  if (left?.kind !== "String") return undefined;
  if (expression.operator === "=" && right?.kind === "String") return left.value === right.value;
  return expression.operator === "\\in" &&
    right?.kind === "SetEnumeration" &&
    right.elements.every((element) => element.kind === "String")
    ? right.elements.some((element) => element.kind === "String" && element.value === left.value)
    : undefined;
};

const simplify = (expression: Expression): Expression => {
  switch (expression.kind) {
    case "Apply": {
      const truth = compare(expression);
      if (truth !== undefined) return createTruth(truth);
      const condition = getTruth(expression.args[0]);
      if (condition === undefined) return expression;
      if (expression.operator === "~") return createTruth(!condition);
      if (expression.operator !== "=>") return expression;
      return condition ? expression.args[1] : createTruth(true);
    }
    case "If": {
      const condition = getTruth(expression.condition);
      if (condition === undefined) return expression;
      return condition ? expression.consequent : expression.alternative;
    }
    case "Case": {
      const arms = expression.arms.filter((arm) => getTruth(arm.condition) !== false);
      const first = arms[0];
      if (first === undefined) return expression.other ?? expression;
      return getTruth(first.condition) === true ? first.body : { ...expression, arms };
    }
    case "And":
    case "Or": {
      const isAnd = expression.kind === "And";
      if (expression.operands.some((operand) => getTruth(operand) === !isAnd)) {
        return createTruth(!isAnd);
      }
      const operands = expression.operands.filter((operand) => getTruth(operand) !== isAnd);
      if (operands.length === 0) return createTruth(isAnd);
      return operands.length === 1 ? operands[0] : { ...expression, operands };
    }
    default:
      return expression;
  }
};

/** The case of definition that the strings among args choose, where it has many cases. */
export const createArm = (
  definition: OperatorDefinition,
  unfolding: Unfolding,
  args: readonly Value[],
  suffix: string,
): Arm | undefined => {
  const body = definition.body;
  if (body.kind !== "Case" || body.arms.length <= ARM_LIMIT) return undefined;
  const literals = new Map(
    definition.params.flatMap((param, index) => {
      const value = args[index];
      return typeof value === "string"
        ? [[param.name, { kind: "String", value, location: LOCATION }] as const]
        : [];
    }),
  );
  if (literals.size === 0) return undefined;
  const params = definition.params.filter((param) => !literals.has(param.name));
  const names = params.map((param) => param.name).join(", ");
  const writeArm = (name: string, expression: Expression) => {
    const specialized = mapExpression(applyOperators(expression, literals), simplify);
    return printOperator({ ...definition, name, params, body: specialized, isRecursive: false });
  };
  const operands = definition.params
    .map((param) => {
      const literal = literals.get(param.name);
      return literal === undefined ? param.name : JSON.stringify(literal.value);
    })
    .join(", ");
  const name = `JsArm${suffix}`;
  const premiseName = `JsArmPremise${suffix}`;
  const text = writeArm(name, body);
  if (text === undefined) return undefined;
  const premise =
    unfolding.condition === undefined ? undefined : writeArm(premiseName, unfolding.condition);
  const lemma = `JsArmed${suffix}`;
  const enter = `JsArmEntered${suffix}`;
  return {
    kept: definition.params.flatMap((param, index) => (literals.has(param.name) ? [] : [index])),
    body: name,
    lemma,
    premise: premise === undefined ? undefined : premiseName,
    enter: premise === undefined ? undefined : enter,
    definitions: premise === undefined ? [text] : [text, premise],
    proofs: [
      `LEMMA ${lemma} == \\A ${names} : ${unfolding.body}(${operands}) = ${name}(${names})\n  BY JsSMT DEF ${unfolding.body}, ${name}`,
      ...(premise === undefined
        ? []
        : [
            `LEMMA ${enter} == \\A ${names} : ${premiseName}(${names}) => ${unfolding.premise}(${operands})\n  BY JsSMT DEF ${unfolding.premise}, ${premiseName}`,
          ]),
    ],
  };
};
