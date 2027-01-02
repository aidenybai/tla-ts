import ts from "@typescript/typescript6";

const DEPTH = 3;

const KINDS = [
  ["undefined", ts.TypeFlags.Undefined],
  ["null", ts.TypeFlags.Null],
  ["boolean", ts.TypeFlags.BooleanLike],
  ["number", ts.TypeFlags.NumberLike],
  ["bigint", ts.TypeFlags.BigIntLike],
  ["string", ts.TypeFlags.StringLike],
  ["symbol", ts.TypeFlags.ESSymbolLike],
  ["object", ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive],
] as const;

type Kind = (typeof KINDS)[number][0];

const PRIMITIVE_KINDS = new Set<Kind | undefined>([
  "boolean",
  "number",
  "bigint",
  "string",
  "symbol",
]);

type PrimitiveKind = Extract<Kind, "boolean" | "number" | "string">;

interface Member {
  type: ts.Type;
  /** The kind of value, unless the type doesn't tell it. */
  kind: Kind | undefined;
}

const getKind = (type: ts.Type): Kind | undefined => {
  const parts = type.isIntersection() ? type.types : [type];
  const kinds = KINDS.filter((kind) => parts.some((part) => (part.flags & kind[1]) !== 0));
  return kinds[0]?.[0];
};

const listMembers = (type: ts.Type): readonly Member[] =>
  (type.isUnion() ? type.types : [type]).map((member) => ({ type: member, kind: getKind(member) }));

/** Whether a type says that a value may be an object, or says nothing about it. */
export const isMaybeObjectType = (type: ts.Type) =>
  listMembers(type).some((member) => member.kind === undefined || member.kind === "object");

export const isOptional = (property: ts.Symbol) => (property.flags & ts.SymbolFlags.Optional) !== 0;

const isNamedBySymbol = (property: ts.Symbol) => property.escapedName.toString().startsWith("__@");

/** Finds the property with the same key, which getProperty doesn't do for a symbol. */
export const findProperty = (type: ts.Type, property: ts.Symbol) =>
  isNamedBySymbol(property)
    ? type.getProperties().find((other) => other.escapedName === property.escapedName)
    : type.getProperty(property.name);

/** Creates the checks which values two types have in common. */
export const createSharedTypes = (checker: ts.TypeChecker) => {
  const getLiteral = (type: ts.Type) => {
    if (type.isStringLiteral() || type.isNumberLiteral()) return type.value;
    return (type.flags & ts.TypeFlags.BooleanLiteral) === 0
      ? undefined
      : checker.typeToString(type) === "true";
  };

  const getPrimitiveType = (kind: PrimitiveKind) => {
    if (kind === "boolean") return checker.getBooleanType();
    return kind === "number" ? checker.getNumberType() : checker.getStringType();
  };

  const findIndexType = (type: ts.Type, key: string) =>
    checker
      .getIndexInfosOfType(type)
      .find((info) =>
        (info.keyType.flags & ts.TypeFlags.NumberLike) === 0
          ? checker.isTypeAssignableTo(checker.getStringLiteralType(key), info.keyType)
          : String(Number(key)) === key,
      )?.type;

  const isList = (type: ts.Type) => checker.isArrayType(type) || checker.isTupleType(type);

  const isFieldApart = (property: ts.Symbol, type: ts.Type, depth: number) => {
    const other = findProperty(type, property);
    if (isOptional(property) && (other === undefined || isOptional(other))) return false;
    if (other === undefined && isNamedBySymbol(property)) return false;
    const otherType =
      other === undefined ? findIndexType(type, property.name) : checker.getTypeOfSymbol(other);
    return (
      otherType !== undefined &&
      isObjectApart(checker.getTypeOfSymbol(property), otherType, depth - 1)
    );
  };

  const isAnyFieldApart = (left: ts.Type, right: ts.Type, depth: number) =>
    left.getProperties().some((property) => isFieldApart(property, right, depth));

  const isPrimitiveApart = (primitive: ts.Type, object: ts.Type, depth: number) =>
    isList(object) ||
    object.getCallSignatures().length > 0 ||
    (depth > 0 && isAnyFieldApart(object, checker.getApparentType(primitive), depth));

  const isMixedApart = (left: Member, right: Member, depth: number): boolean => {
    if (left.kind === "object" && right.kind === "object") {
      return (
        depth > 0 &&
        !(isList(left.type) && isList(right.type)) &&
        (isAnyFieldApart(left.type, right.type, depth) ||
          isAnyFieldApart(right.type, left.type, depth))
      );
    }
    if (left.kind === "object" && PRIMITIVE_KINDS.has(right.kind)) {
      return isPrimitiveApart(right.type, left.type, depth);
    }
    return right.kind === "object" && PRIMITIVE_KINDS.has(left.kind)
      ? isPrimitiveApart(left.type, right.type, depth)
      : isMemberApart(left, right, depth);
  };

  const isMemberApart = (left: Member, right: Member, depth: number): boolean => {
    if (left.kind === undefined || right.kind === undefined) return false;
    if (left.kind !== right.kind) {
      if (right.kind === "object") return !checker.isTypeAssignableTo(left.type, right.type);
      return left.kind !== "object" || !checker.isTypeAssignableTo(right.type, left.type);
    }
    if (left.kind !== "object") {
      const literals = [getLiteral(left.type), getLiteral(right.type)];
      return !literals.includes(undefined) && literals[0] !== literals[1];
    }
    const isLeftList = isList(left.type);
    if (isLeftList !== isList(right.type)) {
      return !(
        checker.isTypeAssignableTo(left.type, right.type) ||
        checker.isTypeAssignableTo(right.type, left.type)
      );
    }
    if (isLeftList || depth === 0) return false;
    return (
      isAnyFieldApart(left.type, right.type, depth) || isAnyFieldApart(right.type, left.type, depth)
    );
  };

  const isObjectApart = (left: ts.Type, right: ts.Type, depth: number): boolean => {
    const others = listMembers(right);
    return listMembers(left).every((member) =>
      others.every((other) => isMixedApart(member, other, depth)),
    );
  };

  const isApart = (left: ts.Type, right: ts.Type) => {
    const others = listMembers(right);
    return listMembers(left).every((member) =>
      others.every((other) => isMemberApart(member, other, DEPTH)),
    );
  };

  return {
    findIndexType,
    isApart,
    isObjectApart: (left: ts.Type, right: ts.Type) => isObjectApart(left, right, DEPTH),
    listLiterals: (type: ts.Type, kind: PrimitiveKind) => {
      const literals: (string | number | boolean)[] = [];
      for (const member of listMembers(type)) {
        const isFitting =
          member.kind === undefined ||
          member.kind === kind ||
          (member.kind === "object" &&
            checker.isTypeAssignableTo(getPrimitiveType(kind), member.type));
        if (!isFitting) continue;
        const literal = member.kind === kind ? getLiteral(member.type) : undefined;
        if (literal === undefined) return undefined;
        literals.push(literal);
      }
      return literals;
    },
    hasKind: (type: ts.Type, kind: Kind) =>
      listMembers(type).some((member) => member.kind === undefined || member.kind === kind),
  };
};
