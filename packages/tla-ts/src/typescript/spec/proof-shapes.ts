import ts from "@typescript/typescript6";
import type { Expression } from "../../ast";
import { createRecord, createTuple, type Value } from "../../values";
import { isTypeReference } from "../context";
import { printExpression } from "./proof-slice";
import { getRecordField } from "./proof-terms";
import {
  applySymbolic,
  createBooleanSymbol,
  createInteger,
  createSequence,
  type Interval,
  type Symbols,
  type SymbolicSequence,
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

interface ChoiceShape {
  kind: "choice";
  /** The strings that a value is one of. */
  names: readonly string[];
}

interface LiteralShape {
  kind: "literal";
  value: number;
}

export interface RecordShape {
  kind: "record";
  fields: readonly ShapedField[];
}

/** Sequences of records whose fields hold no other values that JS.tla allocates. */
export interface ListShape {
  kind: "list";
  /** The name of the set of the elements in the proof. */
  set: string;
  element: RecordShape;
  /** The set of the elements as a term. */
  text: string;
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
export type ArgumentShape =
  | ScalarShape
  | ArrayShape
  | ChoiceShape
  | LiteralShape
  | RecordShape
  | ListShape
  | TupleShape;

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

/** What the name of the set of a parameter's records starts with. */
export const RECORDS = "JsRecords_";

const readList = (element: ShapedDomain, name: string): ShapedDomain => {
  const shape = element.shape;
  if (shape?.kind === "integer") {
    return { text: `Seq(${element.text})`, shape: { kind: "array", element: shape } };
  }
  const isFlat =
    shape?.kind === "record" &&
    shape.fields.every((field) => field.shape.kind === "integer" || field.shape.kind === "choice");
  if (!isFlat) return { text: `Seq(${element.text})`, shape: undefined };
  const set = `${RECORDS}${name}`;
  return { text: `Seq(${set})`, shape: { kind: "list", set, element: shape, text: element.text } };
};

/** The numbers of set, where it lists numbers alone. */
export const findNumbers = (set: Expression) => {
  if (set.kind !== "SetEnumeration") return undefined;
  const numbers = set.elements.flatMap((element) => {
    const isNegative = element.kind === "Apply" && element.operator === "-.";
    const digits = isNegative ? element.args[0] : element;
    return digits.kind === "Number" ? [isNegative ? -digits.value : digits.value] : [];
  });
  return numbers.length === set.elements.length ? numbers : undefined;
};

/** What a proof knows of the elements of set, the domain of the action's parameter called name. */
export const readDomain = (set: Expression, name: string): ShapedDomain => {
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
      domain: readDomain(field.value, `${name}_${field.name}`),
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
    const factors = set.factors.map((factor, index) => readDomain(factor, `${name}_${index + 1}`));
    const elements = factors.flatMap((factor) => factor.shape ?? []);
    return {
      text: factors.map((factor) => factor.text).join(" \\X "),
      shape: elements.length === factors.length ? { kind: "tuple", elements } : undefined,
    };
  }
  const sequences = set.kind === "Apply" && set.operator === "UNION" ? set.args[0] : undefined;
  if (sequences?.kind === "SetMap" && sequences.expression.kind === "FunctionSet") {
    return readList(readDomain(sequences.expression.range, name), name);
  }
  return { text, shape: undefined };
};

/** The shape that every element of values has, where it is one. */
export const findElementShape = (values: readonly Value[]): ScalarShape | undefined => {
  if (values.length === 0) return undefined;
  if (values.every((value) => getInteger(value) !== undefined)) return { kind: "integer" };
  return values.every((value) => getRecordField(value, "type") === "boolean")
    ? { kind: "boolean" }
    : undefined;
};

/** The set of the JS.tla values of shape. */
export const getElementSet = (shape: ScalarShape) =>
  shape.kind === "integer" ? "JsInts" : "JsBools";

/** The set of the values that the variable of a place of shape ranges over. */
export const getVariableSet = (shape: Shape) => {
  if (shape.kind === "array" || shape.kind === "set") {
    return `JsLists(${getElementSet(shape.element)})`;
  }
  return shape.kind === "integer" ? "JsIntRange" : "BOOLEAN";
};

/** The integer of value, where value is a JS.tla number that holds one. */
export const getInteger = (value: Value) => {
  if (getRecordField(value, "type") !== "number") return undefined;
  const number = getRecordField(value, "value");
  return number === undefined || getRecordField(number, "k") !== "int"
    ? undefined
    : getRecordField(number, "i");
};

/** A JS.tla number whose integer is integer. */
export const createJsInteger = (symbols: Symbols, integer: Value) =>
  createRecord([
    ["type", "number"],
    [
      "value",
      createRecord([
        ["k", "int"],
        ["neg", applySymbolic(symbols, "<", [integer, 0]) ?? Number(integer) < 0],
        ["i", integer],
        ["m", createTuple([])],
        ["e", 0],
      ]),
    ],
  ]);

/** A JS.tla number whose integer is the symbol variable. */
export const createSymbolicNumber = (symbols: Symbols, variable: string) =>
  createJsInteger(symbols, createInteger(symbols, variable));

/** The JS.tla number or boolean of shape whose integer or truth term names. */
export const createScalar = (symbols: Symbols, shape: ScalarShape, term: string) =>
  shape.kind === "integer"
    ? createSymbolicNumber(symbols, term)
    : createRecord([
        ["type", "boolean"],
        ["value", createBooleanSymbol(symbols, term)],
      ]);

const getScalarParts = (shape: ScalarShape, term: string, range: Interval): ShapedParts =>
  shape.kind === "integer"
    ? { intervals: [[term, range]], facts: [] }
    : { intervals: [], facts: [`${term} \\in BOOLEAN`] };

/** What the elements of a sequence of numbers or booleans of shape are. */
export const getElements = (
  symbols: Symbols,
  shape: ScalarShape,
): Pick<SymbolicSequence, "set" | "getElement"> => ({
  set: getElementSet(shape),
  getElement: (element) => {
    const term = shape.kind === "integer" ? `${element}.value.i` : `${element}.value`;
    return {
      value: createScalar(symbols, shape, term),
      ...getScalarParts(shape, term, symbols.range),
    };
  },
});

/** The sequence of numbers or booleans of shape that source names. */
export const createElements = (symbols: Symbols, shape: ScalarShape, source: string) =>
  createSequence(symbols, { source, size: `Len(${source})`, ...getElements(symbols, shape) });

/** What the proof of a step takes of the variable of a place of shape: the range of each integer and the facts of the others. */
export const getVariableParts = (shape: Shape, variable: string, range: Interval): ShapedParts =>
  shape.kind === "array" || shape.kind === "set"
    ? {
        intervals: [[`Len(${variable})`, { low: 0, high: range.high }]],
        facts: [`${variable} \\in Seq(${getElementSet(shape.element)})`],
      }
    : getScalarParts(shape, variable, range);
