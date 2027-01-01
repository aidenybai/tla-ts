import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { formatString } from "../printer";
import { isGlobalType, isTypeReference } from "./context";
import type { Lengths } from "./proof-lengths";
import { isTlaString } from "./spec/units";

export const formatProofString = (value: string, node: ts.Node) => {
  if (!isTlaString(value)) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove a string with a character TLA+ strings lack: ${JSON.stringify(value)}`,
      node,
    );
  }
  return formatString(value);
};

export const isSetType = (checker: ts.TypeChecker, type: ts.Type) =>
  isGlobalType(checker, type, ["Set", "ReadonlySet"]);

const isMapType = (checker: ts.TypeChecker, type: ts.Type) =>
  isGlobalType(checker, type, ["Map", "ReadonlyMap"]);

const isEveryMember = (type: ts.Type, flags: ts.TypeFlags): boolean =>
  type.isUnion()
    ? type.types.every((member) => isEveryMember(member, flags))
    : (type.flags & flags) !== 0;

export const isBooleanType = (type: ts.Type) => isEveryMember(type, ts.TypeFlags.BooleanLike);

export const isMaybeBooleanType = (type: ts.Type): boolean =>
  !isBooleanType(type) &&
  (type.isUnion()
    ? type.types.some((member) => isBooleanType(member) || isMaybeBooleanType(member))
    : (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0);

export const isNumberType = (type: ts.Type) =>
  isEveryMember(type, ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike);

export const isStringType = (type: ts.Type) => isEveryMember(type, ts.TypeFlags.StringLike);

export const isPrimitiveType = (type: ts.Type): boolean =>
  type.isUnion()
    ? type.types.every(isPrimitiveType)
    : isBooleanType(type) || isNumberType(type) || isStringType(type);

export const getIndexValueType = (checker: ts.TypeChecker, type: ts.Type) =>
  checker.getIndexInfoOfType(type, ts.IndexKind.String)?.type;

const getUnprovableKind = (checker: ts.TypeChecker, type: ts.Type) => {
  if (type.flags & ts.TypeFlags.Any) return "any";
  if (type.flags & ts.TypeFlags.Unknown) return "unknown";
  if (type.flags & ts.TypeFlags.Never) return "never";
  if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) return "undefined";
  if (type.flags & ts.TypeFlags.Null) return "null";
  if (type.flags & ts.TypeFlags.ESSymbolLike) return "a symbol";
  if (type.flags & ts.TypeFlags.EnumLike) return "an enum";
  if (isMapType(checker, type)) return "a Map";
  if (type.getCallSignatures().length > 0) return "a function";
  const declaration = type.getSymbol()?.valueDeclaration;
  return declaration !== undefined && ts.isClassLike(declaration)
    ? "an instance of a class"
    : undefined;
};

const getLiteral = (checker: ts.TypeChecker, type: ts.Type, node: ts.Node) => {
  if (type.isStringLiteral()) return formatProofString(type.value, node);
  if (type.isNumberLiteral()) return Number.isInteger(type.value) ? String(type.value) : undefined;
  if (type.isLiteral() && typeof type.value === "object") {
    return `${type.value.negative ? "-" : ""}${type.value.base10Value}`;
  }
  if (type.flags & ts.TypeFlags.BooleanLiteral) {
    return checker.typeToString(type) === "true" ? "TRUE" : "FALSE";
  }
  return undefined;
};

export const INTEGER_ASSUMPTION = "Numbers are integers, and no result passes 2^53";

/** The TLA+ set of the values a TypeScript type takes, with number as Int, where the arrays that keep a length have it. */
export const getDomain = (
  checker: ts.TypeChecker,
  type: ts.Type,
  node: ts.Node,
  lengths?: Lengths,
): string => {
  if (type.flags & ts.TypeFlags.Boolean) return "BOOLEAN";
  const literal = getLiteral(checker, type, node);
  if (literal !== undefined) return `{${literal}}`;
  if (type.isUnion()) {
    const literals = type.types.map((member) => getLiteral(checker, member, node));
    if (literals.every((member) => member !== undefined)) return `{${literals.join(", ")}}`;
    return type.types.map((member) => getDomain(checker, member, node)).join(" \\cup ");
  }
  if (type.flags & (ts.TypeFlags.Number | ts.TypeFlags.BigInt)) return "Int";
  if (type.flags & ts.TypeFlags.String) return "STRING";
  const typeArguments = isTypeReference(type) ? checker.getTypeArguments(type) : [];
  if (checker.isTupleType(type)) {
    return typeArguments.length === 0
      ? "{<<>>}"
      : typeArguments.map((element) => getDomain(checker, element, node)).join(" \\X ");
  }
  if (checker.isArrayType(type)) {
    const elements = getDomain(checker, typeArguments[0], node, lengths?.elements);
    if (lengths?.length !== undefined) return `[1..${lengths.length} -> ${elements}]`;
    return lengths?.isGrown === true && lengths.least !== undefined && lengths.least > 0
      ? `SeqFrom(${elements}, ${lengths.least})`
      : `Seq(${elements})`;
  }
  if (isSetType(checker, type)) {
    if (!isPrimitiveType(typeArguments[0])) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a Set of objects, which JavaScript compares by identity: keep numbers, strings or booleans in it",
        node,
      );
    }
    return `SUBSET ${getDomain(checker, typeArguments[0], node)}`;
  }
  const kind = getUnprovableKind(checker, type) ?? checker.typeToString(type);
  if (getUnprovableKind(checker, type) !== undefined || (type.flags & ts.TypeFlags.Object) === 0) {
    throw new TlaTypeScriptError(`tla-ts can't prove a value of type ${kind}`, node);
  }
  const indexValue = getIndexValueType(checker, type);
  if (indexValue !== undefined) return `[STRING -> ${getDomain(checker, indexValue, node)}]`;
  const properties = type.getProperties();
  if (properties.length === 0) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove a value of type ${kind}, which has no fields`,
      node,
    );
  }
  const fields = properties.map((property) => {
    if (property.flags & ts.SymbolFlags.Optional) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove an optional field: give ${property.name} a value in every ${kind}`,
        node,
      );
    }
    const domain = getDomain(
      checker,
      checker.getTypeOfSymbol(property),
      node,
      lengths?.fields?.get(property.name),
    );
    return `${property.name}: ${domain}`;
  });
  return `[${fields.join(", ")}]`;
};
