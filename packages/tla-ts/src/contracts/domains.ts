import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { isTypeReference } from "../typescript/context";
import { formatProofString, getDomain, isPrimitiveType } from "../typescript/proof-domains";

export const isObjectType = (type: ts.Type) =>
  !isPrimitiveType(type) &&
  (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Union | ts.TypeFlags.Intersection)) !== 0;

export const isOpaqueType = (type: ts.Type) =>
  (type.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.Unknown)) !== 0;

const MAXIMUM_HELD_TYPES = 100;

export const isHoldingUnknown = (checker: ts.TypeChecker, type: ts.Type) => {
  const held = new Set([type]);
  for (const part of held) {
    if ((part.flags & ts.TypeFlags.Unknown) !== 0 || held.size > MAXIMUM_HELD_TYPES) return true;
    if (isPrimitiveType(checker.getNonNullableType(part))) continue;
    const inner = part.isUnionOrIntersection()
      ? part.types
      : [
          ...(isTypeReference(part) ? checker.getTypeArguments(part) : []),
          ...(checker.isArrayLikeType(part) ? [] : part.getProperties()).map((property) =>
            checker.getTypeOfSymbol(property),
          ),
          ...checker.getIndexInfosOfType(part).map((info) => info.type),
        ];
    for (const innerType of inner) held.add(innerType);
  }
  return false;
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
