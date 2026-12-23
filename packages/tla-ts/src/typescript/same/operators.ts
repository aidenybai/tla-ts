import ts from "@typescript/typescript6";
import type { Machine } from "./machine";
import type { Operator, Term } from "./terms";
import type { Item, PrimitiveKind, Value } from "./values";

const Kind = ts.SyntaxKind;

const ARITHMETIC = new Map<ts.SyntaxKind, Operator>([
  [Kind.PlusToken, "add"],
  [Kind.MinusToken, "subtract"],
  [Kind.AsteriskToken, "multiply"],
  [Kind.SlashToken, "divide"],
  [Kind.PercentToken, "remainder"],
  [Kind.AsteriskAsteriskToken, "power"],
  [Kind.AmpersandToken, "bitAnd"],
  [Kind.BarToken, "bitOr"],
  [Kind.CaretToken, "bitXor"],
  [Kind.LessThanLessThanToken, "shiftLeft"],
  [Kind.GreaterThanGreaterThanToken, "shiftRight"],
  [Kind.GreaterThanGreaterThanGreaterThanToken, "shiftRightUnsigned"],
]);

const TYPE_NAMES: Record<Exclude<Item["kind"], "uninitialized">, string> = {
  undefined: "undefined",
  null: "object",
  boolean: "boolean",
  number: "number",
  string: "string",
  reference: "object",
  function: "function",
  builtin: "function",
};

export const createOperators = (machine: Machine) => {
  const terms = machine.terms;

  const primitive = (kind: PrimitiveKind, term: Term): Value => machine.toValue({ kind, term });

  const number = (value: number) => primitive("number", terms.literal("Num", value));

  const string = (value: string) => primitive("string", terms.literal("String", value));

  const boolean = (term: Term) => primitive("boolean", term);

  const getTerm = (value: Value, fallback: Term) => {
    const item = value.length === 1 ? value[0].item : undefined;
    return item !== undefined && "term" in item ? item.term : fallback;
  };

  const getTruth = (value: Value) =>
    terms.or(
      ...value.map((entry) => {
        const item = entry.item;
        const isTruthy =
          item.kind === "boolean"
            ? item.term
            : item.kind === "number"
              ? terms.not(
                  terms.or(
                    terms.apply("isNaN", item.term),
                    terms.apply("isSameNumber", item.term, terms.literal("Num", 0)),
                  ),
                )
              : item.kind === "string"
                ? terms.not(terms.apply("equal", item.term, terms.literal("String", "")))
                : item.kind === "undefined" || item.kind === "null"
                  ? terms.FALSE
                  : terms.TRUE;
        return terms.and(entry.guard, isTruthy);
      }),
    );

  const toNumber = (value: Value, node: ts.Node) =>
    machine.split(value, (item) =>
      item.kind === "number"
        ? machine.toValue(item)
        : item.kind === "undefined"
          ? number(NaN)
          : item.kind === "null"
            ? number(0)
            : item.kind === "boolean"
              ? primitive(
                  "number",
                  terms.choose(item.term, terms.literal("Num", 1), terms.literal("Num", 0)),
                )
              : item.kind === "string"
                ? primitive("number", terms.apply("parseNumber", item.term))
                : machine.stop(node, `it doesn't model ${node.getText()} as a number`),
    );

  const toText = (value: Value, node: ts.Node) =>
    machine.split(value, (item) =>
      item.kind === "string"
        ? machine.toValue(item)
        : item.kind === "number"
          ? primitive("string", terms.apply("formatNumber", item.term))
          : item.kind === "undefined" || item.kind === "null"
            ? string(item.kind)
            : item.kind === "boolean"
              ? primitive(
                  "string",
                  terms.choose(
                    item.term,
                    terms.literal("String", "true"),
                    terms.literal("String", "false"),
                  ),
                )
              : machine.stop(node, `it doesn't model ${node.getText()} as a string`),
    );

  const applyNumbers = (operator: Operator, operands: readonly Value[], node: ts.Node): Value => {
    const numbers = operands.map((operand) =>
      getTerm(toNumber(operand, node), terms.literal("Num", NaN)),
    );
    const term = terms.apply(operator, ...numbers);
    return primitive(term.sort === "Bool" ? "boolean" : "number", term);
  };

  const concatenate = (left: Value, right: Value, node: ts.Node) => {
    const empty = terms.literal("String", "");
    const first = getTerm(toText(left, node), empty);
    const second = getTerm(toText(right, node), empty);
    return primitive(
      "string",
      first === empty
        ? second
        : second === empty
          ? first
          : terms.apply("concatenate", first, second),
    );
  };

  const applyArithmetic = (kind: ts.SyntaxKind, left: Value, right: Value, node: ts.Node) => {
    const operator = ARITHMETIC.get(kind);
    if (operator === undefined) {
      return machine.stop(node, `it doesn't model the operator ${ts.tokenToString(kind)}`);
    }
    if (operator !== "add") return applyNumbers(operator, [left, right], node);
    return machine.split(left, (leftItem) =>
      machine.split(right, (rightItem) =>
        leftItem.kind === "string" || rightItem.kind === "string"
          ? concatenate(machine.toValue(leftItem), machine.toValue(rightItem), node)
          : applyNumbers("add", [machine.toValue(leftItem), machine.toValue(rightItem)], node),
      ),
    );
  };

  const isLess = (left: Value, right: Value, isAtMost: boolean, node: ts.Node) =>
    machine.split(left, (leftItem) =>
      machine.split(right, (rightItem) =>
        leftItem.kind === "string" && rightItem.kind === "string"
          ? boolean(
              isAtMost
                ? terms.not(terms.apply("isTextLess", rightItem.term, leftItem.term))
                : terms.apply("isTextLess", leftItem.term, rightItem.term),
            )
          : applyNumbers(
              isAtMost ? "isAtMost" : "isLess",
              [machine.toValue(leftItem), machine.toValue(rightItem)],
              node,
            ),
      ),
    );

  const isIdenticalItem = (left: Item, right: Item, node: ts.Node): Value => {
    if (left.kind !== right.kind) return boolean(terms.FALSE);
    if (left.kind === "undefined" || left.kind === "null") return boolean(terms.TRUE);
    if ("term" in left && "term" in right) {
      return boolean(
        terms.apply(left.kind === "number" ? "isSameNumber" : "equal", left.term, right.term),
      );
    }
    if (left.kind !== "reference" || right.kind !== "reference") {
      return machine.stop(node, "it doesn't compare functions");
    }
    if (left.id === right.id) return boolean(terms.TRUE);
    const isArgument =
      machine.getObject(left.id).origin !== undefined &&
      machine.getObject(right.id).origin !== undefined;
    if (isArgument) {
      return machine.stop(
        node,
        `it doesn't model whether two arguments are one object, as in ${node.getText()}`,
      );
    }
    return machine.canBeOne(left.id, right.id)
      ? machine.stop(
          node,
          `it doesn't model which of a loop's objects two values are, as in ${node.getText()}`,
        )
      : boolean(terms.FALSE);
  };

  const isIdentical = (left: Value, right: Value, node: ts.Node) =>
    machine.split(left, (leftItem) =>
      machine.split(right, (rightItem) => isIdenticalItem(leftItem, rightItem, node)),
    );

  const isNullish = (value: Value) =>
    terms.or(
      ...value.map((entry) =>
        entry.item.kind === "undefined" || entry.item.kind === "null" ? entry.guard : terms.FALSE,
      ),
    );

  const getTypeName = (value: Value) =>
    machine.split(value, (item) => {
      if (item.kind === "reference" && machine.getObject(item.id).origin !== undefined) {
        machine.assumptions.add("object");
      }
      return item.kind === "uninitialized" ? machine.UNDEFINED : string(TYPE_NAMES[item.kind]);
    });

  return {
    primitive,
    number,
    string,
    boolean,
    getTerm,
    getTruth,
    toNumber,
    toText,
    applyNumbers,
    applyArithmetic,
    concatenate,
    isLess,
    isIdentical,
    isNullish,
    getTypeName,
  };
};

export type Operators = ReturnType<typeof createOperators>;
