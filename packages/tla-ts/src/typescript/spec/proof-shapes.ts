import ts from "@typescript/typescript6";
import { createRecord, type Value } from "../../values";
import { createSymbolicNumber } from "./proof-family";
import { getRecordField } from "./proof-terms";
import { createBooleanSymbol, createInteger, type Interval, type Symbols } from "./proof-symbols";

/** What a proof knows of every value that a binding or an argument holds. */
export type Shape = "integer" | "boolean";

/** The shape of type's values, where a proof can name each of them with symbols. */
export const getShape = (type: ts.Type): Shape | undefined => {
  if (type.flags & ts.TypeFlags.NumberLike) return "integer";
  if (type.flags & ts.TypeFlags.BooleanLike) return "boolean";
  const shapes = type.isUnion() ? new Set(type.types.map(getShape)) : new Set<undefined>();
  return shapes.size === 1 ? [...shapes][0] : undefined;
};

/** The shape of the elements of an action's parameter domain. */
export const getDomainShape = (domain: string): Shape | undefined => {
  if (domain === "JsIntRange") return "integer";
  return domain === "BOOLEAN" ? "boolean" : undefined;
};

/** The TLA+ formula that value, a lowered binding, has shape. */
export const getShapeFormula = (shape: Shape, value: string) =>
  shape === "integer" ? `IsJsInt(${value})` : `IsJsBool(${value})`;

/** The JS.tla value of shape that term names, over the symbols of its parts. */
export const createShapedValue = (symbols: Symbols, shape: Shape, term: string): Value =>
  shape === "integer"
    ? createSymbolicNumber(symbols, `${term}.value.i`)
    : createRecord([
        ["type", "boolean"],
        ["value", createBooleanSymbol(symbols, `${term}.value`)],
      ]);

/** The TLA+ value of shape that an action's parameter called name holds. */
export const createShapedArgument = (symbols: Symbols, shape: Shape, name: string) =>
  shape === "integer" ? createInteger(symbols, name) : createBooleanSymbol(symbols, name);

/** What the proof of a step takes of the parts of a value: the range of each integer and the facts of the others. */
export const getShapedParts = (shape: Shape, term: string, range: Interval) =>
  shape === "integer"
    ? { intervals: [[`${term}.value.i`, range] as const], facts: [] }
    : { intervals: [], facts: [`${term}.value \\in BOOLEAN`] };

/** What value's shape asks of the terms in it, beyond its form. */
export const getShapeFacts = (
  shape: Shape,
  value: Value,
  getTermText: (inner: Value) => string,
): string[] => {
  if (shape === "boolean") return [];
  const number = getRecordField(value, "value");
  const integer = number === undefined ? undefined : getRecordField(number, "i");
  const isNegative = number === undefined ? undefined : getRecordField(number, "neg");
  if (integer === undefined || isNegative === undefined) return [];
  const term = getTermText(integer);
  const sign = getTermText(isNegative);
  return [
    `${term} \\in JsIntRange`,
    ...(sign === `(${term} < 0)` ? [] : [`${sign} = (${term} < 0)`]),
  ];
};
