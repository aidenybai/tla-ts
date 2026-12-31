import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { isTypeReference } from "../typescript/context";
import { formatProofString, getDomain, isPrimitiveType } from "../typescript/proof-domains";

export const isObjectType = (type: ts.Type) =>
  !isPrimitiveType(type) &&
  (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Union | ts.TypeFlags.Intersection)) !== 0;

export const isOpaqueType = (type: ts.Type) =>
  (type.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.Unknown)) !== 0;

export const isHoldingUnknown = (
  checker: ts.TypeChecker,
  type: ts.Type,
  seen = new Set<ts.Type>(),
): boolean => {
  if ((type.flags & ts.TypeFlags.Unknown) !== 0) return true;
  if (isPrimitiveType(type) || seen.has(type)) return false;
  seen.add(type);
  const parts = type.isUnionOrIntersection()
    ? type.types
    : checker.isArrayLikeType(type) && isTypeReference(type)
      ? checker.getTypeArguments(type)
      : type.getProperties().map((property) => checker.getTypeOfSymbol(property));
  return parts.some((part) => isHoldingUnknown(checker, part, seen));
};

export const isVoidType = (type: ts.Type) =>
  (type.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0;

export const getKeySet = (checker: ts.TypeChecker, type: ts.Type, node: ts.Node) => {
  if (
    checker.isArrayLikeType(type) ||
    isPrimitiveType(type) ||
    checker.getIndexInfosOfType(type).length > 0
  ) {
    throw new TlaTypeScriptError(
      "tla-ts needs an array, or a record whose type lists its keys, such as Record<Account, number>: a Record<string, number> has no value for most strings",
      node,
    );
  }
  return `{${type
    .getProperties()
    .map((property) => formatProofString(property.name, node))
    .join(", ")}}`;
};

export const getValueDomain = (
  checker: ts.TypeChecker,
  type: ts.Type,
  node: ts.Node,
): string | undefined => {
  if (isOpaqueType(type)) return undefined;
  if (isVoidType(type)) return '{"undefined"}';
  if (checker.isArrayType(type) && isTypeReference(type)) {
    const elements = getValueDomain(checker, checker.getTypeArguments(type)[0], node);
    if (elements !== undefined) return `Seq(${elements})`;
  }
  if (
    isPrimitiveType(type) ||
    checker.isArrayLikeType(type) ||
    type.isUnion() ||
    type.getProperties().length === 0
  ) {
    return getDomain(checker, type, node);
  }
  const keys = getKeySet(checker, type, node);
  const fields = type.getProperties().map((property) => ({
    name: property.name,
    domain: getValueDomain(checker, checker.getTypeOfSymbol(property), node),
  }));
  if (fields.every((field) => field.domain === fields[0].domain)) {
    return `[${keys} -> ${fields[0].domain}]`;
  }
  return `[${fields.map((field) => `${field.name}: ${field.domain}`).join(", ")}]`;
};
