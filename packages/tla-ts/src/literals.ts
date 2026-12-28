import { formatString } from "./printer";
import { createModelValue, createRecord, createTuple, isTlcInteger, type Value } from "./values";

interface PrimitiveLiteral {
  kind: "primitive";
  value: string | number | boolean | null | undefined;
}

interface ArrayLiteral {
  kind: "array";
  elements: LiteralValue[];
}

interface ObjectLiteral {
  kind: "object";
  entries: [string, LiteralValue][];
}

export type LiteralValue = PrimitiveLiteral | ArrayLiteral | ObjectLiteral;

/** The arguments of each call on literals that the program makes, by the operator that numbers these calls. */
export type LiteralCalls = ReadonlyMap<string, readonly (readonly LiteralValue[])[]>;

export const formatLiteral = (literal: LiteralValue): string => {
  if (literal.kind === "array") return `<<${literal.elements.map(formatLiteral).join(", ")}>>`;
  if (literal.kind === "object") {
    if (literal.entries.length === 0) return "<<>>";
    return literal.entries.every((entry) => /^[A-Za-z_]\w*$/.test(entry[0]))
      ? `[${literal.entries.map((entry) => `${entry[0]} |-> ${formatLiteral(entry[1])}`).join(", ")}]`
      : `(${literal.entries.map((entry) => `${formatString(entry[0])} :> ${formatLiteral(entry[1])}`).join(" @@ ")})`;
  }
  const value = literal.value;
  if (value === undefined) return "Undefined";
  if (value === null) return "Null";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return typeof value === "number" && isTlcInteger(value)
    ? String(value)
    : formatString(String(value));
};

export const createLiteralValue = (literal: LiteralValue): Value => {
  if (literal.kind === "array") return createTuple(literal.elements.map(createLiteralValue));
  if (literal.kind === "object")
    return createRecord(
      literal.entries.map((entry): [string, Value] => [entry[0], createLiteralValue(entry[1])]),
    );
  const value = literal.value;
  if (value === undefined) return createModelValue("Undefined");
  if (value === null) return createModelValue("Null");
  return typeof value === "number" && !isTlcInteger(value) ? String(value) : value;
};
