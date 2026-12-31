import ts from "@typescript/typescript6";
import { isTypeReference, skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";
import { isOfProgram } from "./builtin-uses";
import { getOutermostCast, isHelper, isHelperCall, isPropertyName } from "./read-state";
import { isMemberAccess } from "./skipped-writes";

/** Gives nodes outside the program's files, such as those of a CommonJS module, no symbol and the type any. TypeScript throws for a `this` there. */
export const createFileChecker = (
  checker: ts.TypeChecker,
  files: ReadonlySet<ts.SourceFile>,
): ts.TypeChecker => ({
  ...checker,
  getTypeAtLocation: (node) =>
    files.has(node.getSourceFile()) ? checker.getTypeAtLocation(node) : checker.getAnyType(),
  getSymbolAtLocation: (node) =>
    files.has(node.getSourceFile()) ? checker.getSymbolAtLocation(node) : undefined,
});

const LAX_FLAGS = ts.TypeFlags.Any | ts.TypeFlags.Unknown;

const isLax = (type: ts.Type) => (type.flags & LAX_FLAGS) !== 0;

const isTypeTest = (node: ts.SignatureDeclaration) => {
  if (!("body" in node) || node.body === undefined) return false;
  const only = ts.isBlock(node.body) ? node.body.statements[0] : undefined;
  const given = ts.isBlock(node.body)
    ? only !== undefined && ts.isReturnStatement(only)
      ? only.expression
      : undefined
    : node.body;
  return (
    given !== undefined &&
    ts.isExpression(given) &&
    ts.isBinaryExpression(given) &&
    given.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    ts.isTypeOfExpression(given.left)
  );
};

/** Creates a check whether an expression is a number, a boolean or a string by its type. It holds for no expression once the program may give one of its objects a type that hides it. */
export const createPrimitiveCheck = (files: readonly ts.SourceFile[], checker: ts.TypeChecker) => {
  const isPrimitive = (node: ts.Expression) => isPrimitiveType(checker.getTypeAtLocation(node));

  const isHoldingObject = (node: ts.Node): boolean => {
    if (ts.isTypeNode(node) || (ts.isIdentifier(node) && isPropertyName(node))) return false;
    if (node.kind === ts.SyntaxKind.ThisKeyword) return true;
    if (ts.isExpression(node) && skipCasts(node) === node && isPrimitive(node)) return false;
    return ts.isIdentifier(node)
      ? isOfProgram(node, checker)
      : ts.forEachChild(node, isHoldingObject) === true;
  };

  const isHidingType = (type: ts.Type) =>
    isPrimitiveType(type) || (type.flags & (ts.TypeFlags.Never | ts.TypeFlags.TypeParameter)) !== 0;

  const isShowingPrimitive = (type: ts.Type) => {
    const pending = [type];
    const seen = new Set<ts.Symbol>();
    for (const part of pending) {
      if (isHidingType(part)) return true;
      if (part.isUnionOrIntersection()) pending.push(...part.types);
      if (isTypeReference(part)) pending.push(...checker.getTypeArguments(part));
      const symbol = part.getSymbol();
      if (symbol === undefined || seen.has(symbol)) continue;
      seen.add(symbol);
      if (symbol.declarations?.[0]?.getSourceFile().isDeclarationFile === true) continue;
      for (const property of part.getProperties()) pending.push(checker.getTypeOfSymbol(property));
      for (const signature of part.getCallSignatures()) pending.push(signature.getReturnType());
      const indexed = part.getStringIndexType() ?? part.getNumberIndexType();
      if (indexed !== undefined) pending.push(indexed);
    }
    return false;
  };

  const isCastFreely = (node: ts.Expression): boolean => {
    const outer = node.parent;
    if (!(ts.isAsExpression(outer) || ts.isTypeAssertionExpression(outer))) return false;
    return isLax(checker.getTypeAtLocation(outer)) || isCastFreely(outer);
  };

  const getOutermostExpression = (node: ts.Expression) => {
    const outermost = getOutermostCast(node);
    return ts.isExpression(outermost) ? outermost : node;
  };

  const isHidden = (node: ts.Expression) => {
    const outermost = getOutermostExpression(node);
    const given = checker.getTypeAtLocation(outermost);
    const place = checker.getContextualType(outermost);
    if (outermost !== node && isHidingType(given)) return true;
    if (isLax(given)) return place !== undefined && isShowingPrimitive(place);
    const isRetyped =
      isCastFreely(node) || (outermost !== node && isLax(checker.getTypeAtLocation(node)));
    return (
      (isRetyped && isShowingPrimitive(given)) || (place !== undefined && isPrimitiveType(place))
    );
  };

  const isNarrower = (own: ts.Signature, place: ts.Signature, node: ts.Node) =>
    own.parameters.some((parameter, index) => {
      const other = place.parameters[index];
      if (other === undefined) return false;
      const type = checker.getTypeOfSymbolAtLocation(parameter, node);
      const given = checker.getTypeOfSymbolAtLocation(other, node);
      return isLax(given) ? !isLax(type) : isPrimitiveType(type) && !isPrimitiveType(given);
    });

  const isNarrowerThan = (own: ts.Type, place: ts.Type | undefined, node: ts.Node) =>
    place !== undefined &&
    own
      .getCallSignatures()
      .some((signature) =>
        place.getCallSignatures().some((other) => isNarrower(signature, other, node)),
      );

  const isOverriding = (node: ts.ClassLikeDeclaration) =>
    (node.heritageClauses ?? [])
      .flatMap((clause) => [...clause.types])
      .some((base) =>
        node.members.some((member) => {
          const name = ts.isMethodDeclaration(member) && member.name.getText();
          const known =
            name === false ? undefined : checker.getTypeAtLocation(base).getProperty(name);
          return (
            known !== undefined &&
            isNarrowerThan(
              checker.getTypeAtLocation(member),
              checker.getTypeOfSymbolAtLocation(known, node),
              member,
            )
          );
        }),
      );

  const isLying = (node: ts.SignatureDeclaration) => {
    if (node.type !== undefined && ts.isTypePredicateNode(node.type)) return !isTypeTest(node);
    if (!("body" in node) || node.body === undefined) return false;
    const signature = checker.getSignatureFromDeclaration(node);
    const symbol = node.name && checker.getSymbolAtLocation(node.name);
    return (
      (symbol?.declarations?.length ?? 0) > 1 &&
      signature !== undefined &&
      isLax(checker.getReturnTypeOfSignature(signature))
    );
  };

  const isSettingUntyped = (node: ts.Expression) => {
    const write = node.parent;
    return (
      ts.isBinaryExpression(write) &&
      write.right === node &&
      write.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isMemberAccess(write.left) &&
      isLax(checker.getTypeAtLocation(write.left.expression)) &&
      !isLax(checker.getTypeAtLocation(skipCasts(write.left.expression))) &&
      isHoldingObject(write.left.expression)
    );
  };

  const isTakingPrimitive = (signature: ts.Signature | undefined, node: ts.Node) => {
    for (const parameter of signature?.parameters ?? []) {
      if (isPrimitiveType(checker.getTypeOfSymbolAtLocation(parameter, node))) return true;
    }
    return false;
  };

  const isFreed = (node: ts.Expression) => {
    const outermost = getOutermostExpression(node);
    const place = checker.getContextualType(outermost);
    const isUntyped =
      isLax(checker.getTypeAtLocation(outermost)) || (place !== undefined && isLax(place));
    if (!isUntyped || isHelperCall(outermost.parent)) return false;
    const members = ts.isObjectLiteralExpression(node) ? node.properties : [];
    return (
      checker
        .getTypeAtLocation(node)
        .getCallSignatures()
        .some((signature) => isTakingPrimitive(signature, node)) ||
      members.some(
        (member) =>
          (ts.isMethodDeclaration(member) || ts.isSetAccessor(member)) &&
          isTakingPrimitive(checker.getSignatureFromDeclaration(member), member),
      )
    );
  };

  const isMistyped = (node: ts.Node): boolean => {
    if (isHelper(node) || ts.isTypeNode(node)) return false;
    if (ts.isFunctionLike(node) && isLying(node)) return true;
    if (ts.isClassLike(node) && isOverriding(node)) return true;
    if (ts.isExpression(node) && skipCasts(node) === node && !isPrimitive(node)) {
      if (isNarrowerThan(checker.getTypeAtLocation(node), checker.getContextualType(node), node)) {
        return true;
      }
      if (isFreed(node)) return true;
      if ((isHidden(node) || isSettingUntyped(node)) && isHoldingObject(node)) return true;
    }
    return ts.forEachChild(node, isMistyped) === true;
  };

  let isAnyMistyped: boolean | undefined;
  return (node: ts.Expression) => {
    isAnyMistyped ??= files.some(isMistyped);
    return !isAnyMistyped && isPrimitive(node);
  };
};
