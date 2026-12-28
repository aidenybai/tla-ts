import type ts from "@typescript/typescript6";
import { formatProofString } from "./proof-domains";

export interface Conditional {
  condition: Value;
  whenTrue: Value;
  whenFalse: Value;
}

export interface TextLength {
  integer: Value;
  letters: number;
}

export interface Extremum {
  readonly name: "max" | "min";
  readonly left: Value;
  readonly right: Value;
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
  /** The integer that this one is without its sign. */
  opposite?: Value;
  /** The integer whose size without a sign this is. */
  absolute?: Value;
  /** The two integers that this one is the larger or smaller of. */
  extremum?: Extremum;
  /** The 32-bit integer whose bits this one has inverted. */
  inverted?: Value;
  /** The two integers that this one is the difference of. */
  difference?: Difference;
  /** The two integers that this one is the sum of. */
  sum?: Sum;
  /** An integer and a constant that this one is the sum of. */
  shift?: Shift;
  /** An integer and a constant that this one is the product of. */
  product?: Product;
  /** The division whose remainder this is. */
  remainder?: Division;
  /** The division whose result this is, rounded down. */
  quotient?: Division;
  /** The integer that is ten times this one, which isn't 0. */
  tenfold?: Value;
  /** How many digits a text writes this with, which may start with zeros. */
  width?: number;
  /** The digits of another integer that this one is made of. */
  digits?: Digits;
  /** The text whose length this is, by its one integer and how many other characters it has. */
  textLength?: TextLength;
}

export interface Digits {
  integer: Value;
  from: number;
  to: number;
}

export interface Shift {
  integer: Value;
  offset: bigint;
}

export interface Product {
  factor: Value;
  multiplier: bigint;
}

export interface Division {
  dividend: Value;
  divisor: bigint;
  /** Whether the dividend is known not to be negative. */
  isPositive: boolean;
}

export interface Difference {
  left: Value;
  right: Value;
}

export interface Sum {
  left: Value;
  right: Value;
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

export const TRUE: Value = { ...simple("TRUE"), constant: true };

export const FALSE: Value = { ...simple("FALSE"), constant: false };

export const EMPTY_SET = simple("{}");

export const EMPTY_SEQUENCE = simple("<<>>");

export const getNumber = (constant: bigint): Value => ({
  text: String(constant),
  precedence: constant < 0n ? PREFIX_MINUS : ATOM,
  isSimple: true,
  constant,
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

export const formatEquated = (value: Value) =>
  value.precedence === CONDITIONAL ? value.text : wrap(value, EQUAL.precedence + 1);

export const getApplication = (operator: string, args: readonly Value[]) =>
  atom(`${operator}(${args.map((argument) => argument.text).join(", ")})`);

export const getLength = (value: Value) => atom(`Len(${value.text})`);

export const getTuple = (values: readonly Value[]) =>
  atom(`<<${values.map((value) => value.text).join(", ")}>>`);

export const getConditional = (condition: Value, whenTrue: Value, whenFalse: Value): Value => {
  if (condition.constant === true) return whenTrue;
  if (condition.constant === false) return whenFalse;
  return {
    text: `IF ${condition.text} THEN ${whenTrue.text} ELSE ${whenFalse.text}`,
    precedence: CONDITIONAL,
    conditional: { condition, whenTrue, whenFalse },
  };
};

export const getNot = (value: Value): Value => {
  if (typeof value.constant === "boolean") return value.constant ? FALSE : TRUE;
  return value.negated ?? { text: `~${wrap(value, ATOM)}`, precedence: PREFIX_NOT, negated: value };
};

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
