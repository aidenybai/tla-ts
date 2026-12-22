import ts from "@typescript/typescript6";
import { createRecord, type Value } from "../../values";
import { isTypeReference } from "../context";
import { createSymbolicNumber } from "./proof-family";
import { createSequenceArgument } from "./proof-parameters";
import { getRecordField } from "./proof-terms";
import {
  createBooleanSymbol,
  createInteger,
  createSequence,
  type Interval,
  type Symbols,
} from "./proof-symbols";

interface IntegerShape {
  kind: "integer";
}

interface BooleanShape {
  kind: "boolean";
}

type ScalarShape = IntegerShape | BooleanShape;

interface ArrayShape {
  kind: "array";
  element: ScalarShape;
}

interface SetShape {
  kind: "set";
  element: ScalarShape;
}

interface ShapedParts {
  intervals: (readonly [string, Interval])[];
  facts: string[];
}

/** What a proof knows of every value that a binding or an argument holds. */
export type Shape = ScalarShape | ArrayShape | SetShape;

const isScalar = (shape: Shape | undefined): shape is ScalarShape =>
  shape?.kind === "integer" || shape?.kind === "boolean";

/** The shape of type's values, where a proof can name each of them with symbols. */
export const getShape = (type: ts.Type, checker: ts.TypeChecker): Shape | undefined => {
  if (type.flags & ts.TypeFlags.NumberLike) return { kind: "integer" };
  if (type.flags & ts.TypeFlags.BooleanLike) return { kind: "boolean" };
  if (checker.isArrayType(type)) {
    const elementType = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
    const element = elementType && getShape(elementType, checker);
    return isScalar(element) ? { kind: "array", element } : undefined;
  }
  if (type.symbol?.name === "Set" && isTypeReference(type)) {
    const elementType = checker.getTypeArguments(type)[0];
    const element = elementType && getShape(elementType, checker);
    return element?.kind === "integer" ? { kind: "set", element } : undefined;
  }
  if (!type.isUnion()) return undefined;
  const shapes = type.types.map((inner) => getShape(inner, checker));
  const first = shapes[0];
  return isScalar(first) && shapes.every((shape) => shape?.kind === first.kind) ? first : undefined;
};

/** The shape of the elements of an action's parameter domain. */
export const getDomainShape = (domain: string): Shape | undefined => {
  if (domain === "JsIntRange") return { kind: "integer" };
  if (domain === "Seq(JsIntRange)") return { kind: "array", element: { kind: "integer" } };
  return domain === "BOOLEAN" ? { kind: "boolean" } : undefined;
};

const getElementSet = (shape: ScalarShape) => (shape.kind === "integer" ? "JsInts" : "JsBools");

/** The TLA+ formula that value, a lowered binding, has shape. */
export const getShapeFormula = (shape: Shape, value: string) => {
  if (shape.kind === "array") return `IsJsArray(${value}, ${getElementSet(shape.element)})`;
  if (shape.kind === "set") return `IsJsSet(${value}, ${getElementSet(shape.element)})`;
  return shape.kind === "integer" ? `IsJsInt(${value})` : `IsJsBool(${value})`;
};

/** The JS.tla value of shape that term names, over the symbols of its parts. */
export const createShapedValue = (symbols: Symbols, shape: Shape, term: string): Value => {
  if (shape.kind === "integer") return createSymbolicNumber(symbols, `${term}.value.i`);
  if (shape.kind === "boolean") {
    return createRecord([
      ["type", "boolean"],
      ["value", createBooleanSymbol(symbols, `${term}.value`)],
    ]);
  }
  const source = `${term}.elems`;
  const element = shape.element;
  return createRecord([
    ["type", shape.kind === "set" ? "lset" : "larray"],
    [
      "elems",
      createSequence(symbols, {
        source,
        size: `Len(${source})`,
        set: getElementSet(element),
        getElement: (inner) => ({
          value: createShapedValue(symbols, element, inner),
          ...getShapedParts(element, inner, symbols.range),
        }),
      }),
    ],
  ]);
};

/** The TLA+ value of shape that an action's parameter called name holds. */
export const createShapedArgument = (symbols: Symbols, shape: Shape, name: string) => {
  if (shape.kind === "integer") return createInteger(symbols, name);
  if (shape.kind === "boolean") return createBooleanSymbol(symbols, name);
  return createSequenceArgument(symbols, name, symbols.range);
};

/** What the proof of a step takes of the parts of a value: the range of each integer and the facts of the others. */
export const getShapedParts = (shape: Shape, term: string, range: Interval): ShapedParts => {
  if (shape.kind === "integer") return { intervals: [[`${term}.value.i`, range]], facts: [] };
  if (shape.kind === "boolean") return { intervals: [], facts: [`${term}.value \\in BOOLEAN`] };
  return {
    intervals: [[`Len(${term}.elems)`, { low: 0, high: range.high }]],
    facts: [`${term}.elems \\in Seq(${getElementSet(shape.element)})`],
  };
};

/** What value's shape asks of the terms in it, beyond its form. */
export const getShapeFacts = (
  shape: Shape,
  value: Value,
  getTermText: (inner: Value) => string,
): string[] => {
  if (shape.kind === "boolean") {
    const truth = getRecordField(value, "value");
    return truth === undefined || typeof truth === "boolean"
      ? []
      : [`${getTermText(truth)} \\in BOOLEAN`];
  }
  if (shape.kind === "array" || shape.kind === "set") {
    const elements = getRecordField(value, "elems");
    if (elements === undefined) return [];
    const sequence = getTermText(elements);
    return [`${sequence} \\in Seq(${getElementSet(shape.element)})`, `Len(${sequence}) < IntLimit`];
  }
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
