import ts from "@typescript/typescript6";
import type { Expression } from "../../ast";
import { createRecord, type Value } from "../../values";
import { isTypeReference } from "../context";
import { createSymbolicNumber } from "./proof-family";
import { printExpression } from "./proof-slice";
import { getRecordField } from "./proof-terms";
import { createBooleanSymbol, createSequence, type Interval, type Symbols } from "./proof-symbols";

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

interface ChoiceShape {
  kind: "choice";
  /** The strings that a value is one of. */
  names: readonly string[];
}

interface RecordShape {
  kind: "record";
  fields: readonly ShapedField[];
}

/** A name and what a proof knows of the arguments that it has. */
export interface ShapedField {
  name: string;
  shape: ArgumentShape;
}

interface TupleShape {
  kind: "tuple";
  elements: readonly ArgumentShape[];
}

/** What a proof knows of every argument that an action takes from a set. */
export type ArgumentShape = ScalarShape | ArrayShape | ChoiceShape | RecordShape | TupleShape;

/** The values that an action's parameter ranges over, which a proof takes any integer for each bounded range of. */
export interface ShapedDomain {
  text: string;
  /** Undefined where a proof can't name each value with symbols. */
  shape: ArgumentShape | undefined;
}

/** What a proof takes of the parts of a value: the range of each integer and the facts of the others. */
export interface ShapedParts {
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

/** What a proof knows of the elements of set, the domain of an action's parameter. */
export const readDomain = (set: Expression): ShapedDomain => {
  if (set.kind === "Apply" && set.operator === "..") {
    return { text: "JsIntRange", shape: { kind: "integer" } };
  }
  const text = printExpression(set);
  if (text === "BOOLEAN") return { text, shape: { kind: "boolean" } };
  if (set.kind === "SetEnumeration") {
    const names = set.elements.flatMap((element) =>
      element.kind === "String" ? [element.value] : [],
    );
    const isChoice = names.length > 0 && names.length === set.elements.length;
    return { text, shape: isChoice ? { kind: "choice", names } : undefined };
  }
  if (set.kind === "RecordSet") {
    const fields = set.fields.map((field) => ({
      name: field.name,
      domain: readDomain(field.value),
    }));
    const shaped = fields.flatMap((field) =>
      field.domain.shape === undefined ? [] : [{ name: field.name, shape: field.domain.shape }],
    );
    return {
      text: `[${fields.map((field) => `${field.name} : ${field.domain.text}`).join(", ")}]`,
      shape: shaped.length === fields.length ? { kind: "record", fields: shaped } : undefined,
    };
  }
  if (set.kind === "Product") {
    const factors = set.factors.map(readDomain);
    const elements = factors.flatMap((factor) => factor.shape ?? []);
    return {
      text: factors.map((factor) => factor.text).join(" \\X "),
      shape: elements.length === factors.length ? { kind: "tuple", elements } : undefined,
    };
  }
  const sequences = set.kind === "Apply" && set.operator === "UNION" ? set.args[0] : undefined;
  if (sequences?.kind === "SetMap" && sequences.expression.kind === "FunctionSet") {
    const element = readDomain(sequences.expression.range);
    return {
      text: `Seq(${element.text})`,
      shape:
        element.shape?.kind === "integer" ? { kind: "array", element: element.shape } : undefined,
    };
  }
  return { text, shape: undefined };
};

/** The set of the JS.tla values of shape. */
export const getElementSet = (shape: ScalarShape) =>
  shape.kind === "integer" ? "JsInts" : "JsBools";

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
