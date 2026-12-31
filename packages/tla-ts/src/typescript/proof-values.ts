import type ts from "@typescript/typescript6";
import { formatProofString } from "./proof-domains";

export interface Conditional {
  condition: Value;
  whenTrue: Value;
  whenFalse: Value;
}

export interface Value {
  text: string;
  precedence: number;
  operator?: string;
  /** Whether the text is a name or a literal, which a LET binding wouldn't shorten. */
  isSimple?: boolean;
  conditional?: Conditional;
  /** The state path an object local was read from, with each index as [], which a write under it stales. */
  alias?: string;
  /** The state path whose write may have changed the object, after which a read is an error. */
  stale?: string;
  constant?: bigint | boolean | string;
  isFresh?: boolean;
  negated?: Value;
  /** Whether the value has its declared type, or is a read of such a value that may be undefined. Any other number may be NaN. */
  known?: "typed" | "read";
  bounded?: BoundedWrite;
}

/** A write to an array whose type invariant claims a length, which any write past that length breaks. */
export interface BoundedWrite {
  index: Value;
  length: Value;
  kept: Value;
  before: Value;
}

export interface Binding {
  name: string;
  parameter?: string;
  value: string;
}

export interface BinaryOperator {
  token: string;
  precedence: number;
  associativity: "both" | "left" | "none";
}

export const ATOM = 100;

const PREFIX_NOT = 4;

export const PREFIX_DOMAIN = 9;

export const PREFIX_MINUS = 12;

export const CONDITIONAL = 0;

export const LINE_WIDTH = 80;

export const CONJUNCTION: BinaryOperator = { token: "/\\", precedence: 3, associativity: "both" };
export const DISJUNCTION: BinaryOperator = { token: "\\/", precedence: 3, associativity: "both" };
export const EQUAL: BinaryOperator = { token: "=", precedence: 5, associativity: "none" };
export const UNEQUAL: BinaryOperator = { token: "#", precedence: 5, associativity: "none" };
export const MEMBER: BinaryOperator = { token: "\\in", precedence: 5, associativity: "none" };
export const LESS: BinaryOperator = { token: "<", precedence: 5, associativity: "none" };
export const AT_MOST: BinaryOperator = { token: "<=", precedence: 5, associativity: "none" };
export const MORE: BinaryOperator = { token: ">", precedence: 5, associativity: "none" };
export const AT_LEAST: BinaryOperator = { token: ">=", precedence: 5, associativity: "none" };
export const UNION: BinaryOperator = { token: "\\cup", precedence: 8, associativity: "both" };
export const DIFFERENCE: BinaryOperator = { token: "\\", precedence: 8, associativity: "left" };
export const RANGE: BinaryOperator = { token: "..", precedence: 9, associativity: "none" };
export const PLUS: BinaryOperator = { token: "+", precedence: 10, associativity: "both" };
export const MINUS: BinaryOperator = { token: "-", precedence: 11, associativity: "left" };
export const TIMES: BinaryOperator = { token: "*", precedence: 13, associativity: "both" };
export const CONCATENATION: BinaryOperator = {
  token: "\\o",
  precedence: 13,
  associativity: "both",
};
export const POWER: BinaryOperator = { token: "^", precedence: 14, associativity: "none" };

export const atom = (text: string): Value => ({ text, precedence: ATOM });

export const simple = (text: string): Value => ({ text, precedence: ATOM, isSimple: true });

export const getTyped = (value: Value): Value =>
  value.known === "typed" ? value : { ...value, known: "typed" };

export const getRead = (container: Value, value: Value): Value =>
  container.known === undefined ? value : { ...value, known: "read" };

export const getArithmetic = (value: Value, operands: readonly Value[]): Value =>
  operands.every((operand) => operand.known === "typed") ? getTyped(value) : value;

export const TRUE: Value = { ...simple("TRUE"), constant: true, known: "typed" };

export const FALSE: Value = { ...simple("FALSE"), constant: false, known: "typed" };

export const EMPTY_SET = simple("{}");

export const EMPTY_SEQUENCE = simple("<<>>");

export const getNumber = (constant: bigint): Value => ({
  text: String(constant),
  precedence: constant < 0n ? PREFIX_MINUS : ATOM,
  isSimple: true,
  constant,
  known: "typed",
});

export const getConstant = (constant: bigint | boolean | string, node: ts.Node): Value => {
  if (typeof constant === "boolean") return constant ? TRUE : FALSE;
  if (typeof constant === "string")
    return { ...simple(formatProofString(constant, node)), constant };
  return getNumber(constant);
};

export const wrap = (value: Value, minimum: number) =>
  value.precedence < minimum ? `(${value.text})` : value.text;

const wrapOperand = (operand: Value, operator: BinaryOperator, isChained: boolean) =>
  operand.precedence > operator.precedence ||
  (isChained && operand.precedence === operator.precedence && operand.operator === operator.token)
    ? operand.text
    : `(${operand.text})`;

export const getBinary = (operator: BinaryOperator, left: Value, right: Value): Value => ({
  text: `${wrapOperand(left, operator, operator.associativity !== "none")} ${operator.token} ${wrapOperand(right, operator, operator.associativity === "both")}`,
  precedence: operator.precedence,
  operator: operator.token,
});

/** JavaScript's === of two primitive values, where NaN differs from itself. */
export const getEqual = (left: Value, right: Value, isNumber: boolean): Value => {
  const equal = getBinary(EQUAL, left, right);
  return isNumber && left.known === undefined && right.known === undefined
    ? getBinary(CONJUNCTION, equal, getBinary(MEMBER, left, simple("Int")))
    : equal;
};

export const formatEquated = (value: Value) =>
  value.precedence === CONDITIONAL ? value.text : wrap(value, EQUAL.precedence + 1);

export const getApplication = (operator: string, args: readonly Value[]) =>
  atom(`${operator}(${args.map((argument) => argument.text).join(", ")})`);

export const getLength = (value: Value) => getTyped(atom(`Len(${value.text})`));

export const getTuple = (values: readonly Value[]) =>
  atom(`<<${values.map((value) => value.text).join(", ")}>>`);

export const getConditional = (condition: Value, whenTrue: Value, whenFalse: Value): Value => {
  if (condition.constant === true) return whenTrue;
  if (condition.constant === false) return whenFalse;
  return {
    text: `IF ${condition.text} THEN ${whenTrue.text} ELSE ${whenFalse.text}`,
    precedence: CONDITIONAL,
    conditional: { condition, whenTrue, whenFalse },
    known: whenTrue.known === whenFalse.known ? whenTrue.known : undefined,
  };
};

export const getNot = (value: Value): Value =>
  typeof value.constant === "boolean" ? getNegation(value) : (value.negated ?? getNegation(value));

/** JavaScript's !, which gives a boolean where the value is undefined, so !! is not the value. */
export const getNegation = (value: Value): Value =>
  typeof value.constant === "boolean"
    ? value.constant
      ? FALSE
      : TRUE
    : value.negated?.known === "typed"
      ? value.negated
      : { text: `~${wrap(value, ATOM)}`, precedence: PREFIX_NOT, negated: value, known: "typed" };

export const getAnd = (left: Value, right: Value): Value =>
  left.constant === false || right.constant === true
    ? left
    : left.constant === true || right.constant === false
      ? right
      : getBinary(CONJUNCTION, left, right);

export const getOr = (left: Value, right: Value): Value =>
  left.constant === true || right.constant === false
    ? left
    : left.constant === false || right.constant === true
      ? right
      : getBinary(DISJUNCTION, left, right);

export const getChoice = (condition: Value, whenTrue: Value, whenFalse: Value) => {
  if (whenTrue.text === whenFalse.text) return whenTrue;
  if (whenTrue.constant === true) return getOr(condition, whenFalse);
  if (whenTrue.constant === false) return getAnd(getNot(condition), whenFalse);
  if (whenFalse.constant === true) return getOr(getNot(condition), whenTrue);
  if (whenFalse.constant === false) return getAnd(condition, whenTrue);
  return getConditional(condition, whenTrue, whenFalse);
};

export const getQuantified = (
  quantifier: "\\A" | "\\E",
  name: string,
  domain: Value,
  body: Value,
): Value => {
  if (typeof body.constant !== "boolean") {
    return {
      text: `${quantifier} ${name} \\in ${domain.text} : ${body.text}`,
      precedence: CONDITIONAL,
    };
  }
  if (body.constant === (quantifier === "\\A")) {
    return quantifier === "\\A" ? TRUE : getBinary(UNEQUAL, domain, EMPTY_SET);
  }
  return quantifier === "\\A" ? getBinary(EQUAL, domain, EMPTY_SET) : FALSE;
};

export const pad = (column: number) => " ".repeat(column);

export const formatValue = (value: Value, column: number): string => {
  const conditional = value.conditional;
  if (conditional === undefined || column + value.text.length <= LINE_WIDTH) return value.text;
  const inner = column + 7;
  return `IF ${conditional.condition.text}\n${pad(column + 2)}THEN ${formatValue(conditional.whenTrue, inner)}\n${pad(column + 2)}ELSE ${formatValue(conditional.whenFalse, inner)}`;
};

const formatBinding = (binding: Binding) =>
  `${binding.name}${binding.parameter === undefined ? "" : `(${binding.parameter})`} == ${binding.value}`;

export const formatLets = (lets: readonly Binding[], body: string, column: number | undefined) => {
  if (lets.length === 0) return body;
  const bindings = lets.map(formatBinding);
  return column === undefined
    ? `LET ${bindings.join(" ")} IN ${body}`
    : `LET ${bindings.join(`\n${pad(column + 4)}`)}\n${pad(column)}IN  ${body.replaceAll("\n", `\n${pad(4)}`)}`;
};
