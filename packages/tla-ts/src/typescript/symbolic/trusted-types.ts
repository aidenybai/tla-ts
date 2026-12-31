import ts from "@typescript/typescript6";
import { isTypeReference, skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";
import { isInTarget } from "../same/top-level";
import { isOfProgram } from "./builtin-uses";
import { getOutermostCast, isHelper, isHelperCall, isPropertyName } from "./read-state";
import { getKey, isMemberAccess } from "./skipped-writes";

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

const MOST_PAIRS = 1000;

type TypePair = readonly [own: ts.Type, place: ts.Type];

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

  const listParts = (type: ts.Type) => (type.isUnionOrIntersection() ? type.types : [type]);

  const listMemberPairs = (own: ts.Type, place: ts.Type): TypePair[] => {
    const held = new Map(own.getProperties().map((property) => [property.escapedName, property]));
    const pairs = place.getProperties().flatMap((property): TypePair[] => {
      const known = held.get(property.escapedName);
      return known === undefined
        ? []
        : [[checker.getTypeOfSymbol(known), checker.getTypeOfSymbol(property)]];
    });
    const indexed = place.getStringIndexType() ?? place.getNumberIndexType();
    if (indexed === undefined) return pairs;
    const ownIndexed = own.getStringIndexType() ?? own.getNumberIndexType();
    if (ownIndexed !== undefined) return [...pairs, [ownIndexed, indexed]];
    return [
      ...pairs,
      ...own
        .getProperties()
        .map((property): TypePair => [checker.getTypeOfSymbol(property), indexed]),
    ];
  };

  const listInnerPairs = (own: ts.Type, place: ts.Type): TypePair[] => {
    const signature = own.getCallSignatures()[0];
    const wanted = place.getCallSignatures()[0];
    if (signature !== undefined && wanted !== undefined) {
      return [[signature.getReturnType(), wanted.getReturnType()]];
    }
    return listMemberPairs(own, place);
  };

  const isWritingObject = (target: ts.Expression) => {
    const outermost = getOutermostExpression(target);
    if (!isInTarget(outermost) || isPrimitive(target)) return false;
    const write = outermost.parent;
    return !(
      ts.isBinaryExpression(write) &&
      write.left === outermost &&
      write.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      (isPrimitive(write.right) || !isHoldingObject(write.right))
    );
  };

  const listWrittenKeys = () => {
    const keys = new Set<string | undefined>();
    const visit = (node: ts.Node) => {
      if (isHelper(node) || ts.isTypeNode(node)) return;
      if (isMemberAccess(node) && isWritingObject(node)) keys.add(getKey(node));
      ts.forEachChild(node, visit);
    };
    files.forEach(visit);
    return keys;
  };

  let writtenKeys: ReadonlySet<string | undefined> | undefined;

  /** Whether code that may use an object as anything can put an object where the type says a primitive is. */
  const isFreelyWritten = (own: readonly ts.Type[]) => {
    writtenKeys ??= listWrittenKeys();
    if (writtenKeys.size === 0) return false;
    const pending = [...own];
    const seen = new Set<ts.Type>();
    for (const type of pending) {
      if (seen.size > MOST_PAIRS) return true;
      if (seen.has(type) || isPrimitiveType(type)) continue;
      seen.add(type);
      if (type.isUnionOrIntersection()) {
        pending.push(...type.types);
        continue;
      }
      if (type.isTypeParameter() && type.getConstraint() === undefined) return true;
      if (type.symbol?.declarations?.[0]?.getSourceFile().isDeclarationFile === true) {
        if (isTypeReference(type)) pending.push(...checker.getTypeArguments(type));
        continue;
      }
      const indexed = type.getStringIndexType() ?? type.getNumberIndexType();
      if (indexed !== undefined && isPrimitiveType(indexed)) return true;
      for (const property of type.getProperties()) {
        const held = checker.getTypeOfSymbol(property);
        if (isPrimitiveType(held) && writtenKeys.has(property.name)) return true;
        pending.push(held);
      }
    }
    return false;
  };

  const listHiddenTypes = (own: ts.Type, place: ts.Type) => {
    const isKnown = (property: ts.Symbol) => place.getProperty(property.name) !== undefined;
    return place.getStringIndexType() !== undefined ||
      own.symbol?.declarations?.[0]?.getSourceFile().isDeclarationFile === true ||
      own.getProperties().every(isKnown)
      ? []
      : [own];
  };

  /** Whether code that has an object under the second type may put an object where the first type says a primitive is. */
  const isWidening = (own: ts.Type, place: ts.Type) => {
    const pending: TypePair[] = [[own, place]];
    const seen = new Map<ts.Type, Set<ts.Type>>();
    for (const pair of pending) {
      if (pending.length > MOST_PAIRS) return true;
      for (const type of listParts(pair[0])) {
        for (const wider of listParts(pair[1])) {
          if (type === wider || isLax(type) || seen.get(type)?.has(wider)) continue;
          seen.set(type, (seen.get(type) ?? new Set()).add(wider));
          if (isLax(wider) || (wider.flags & ts.TypeFlags.NonPrimitive) !== 0) {
            if (isFreelyWritten([type])) return true;
            continue;
          }
          if (isFreelyWritten(listHiddenTypes(type, wider))) return true;
          for (const inner of listInnerPairs(type, wider)) {
            if (isPrimitiveType(inner[0]) && !isPrimitiveType(inner[1])) return true;
            pending.push(inner);
          }
        }
      }
    }
    return false;
  };

  const isWidened = (node: ts.Expression) => {
    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) return false;
    const own = checker.getTypeAtLocation(node);
    let cast: ts.Node = node;
    while (cast !== getOutermostCast(node)) {
      cast = cast.parent;
      if (isWidening(own, checker.getTypeAtLocation(cast))) return true;
    }
    const outermost = getOutermostExpression(node);
    if (ts.isThrowStatement(outermost.parent)) return isWidening(own, checker.getAnyType());
    const place = checker.getContextualType(outermost);
    return place !== undefined && isWidening(own, place);
  };

  const isLoopWidening = (node: ts.ForOfStatement) => {
    if (ts.isVariableDeclarationList(node.initializer)) return false;
    const list = checker.getTypeAtLocation(node.expression);
    const own =
      list.getNumberIndexType() ??
      (isTypeReference(list) ? checker.getTypeArguments(list)[0] : undefined);
    return own === undefined || isWidening(own, checker.getTypeAtLocation(node.initializer));
  };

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
    if (ts.isForOfStatement(node) && isLoopWidening(node)) return true;
    if (ts.isExpression(node) && skipCasts(node) === node && !isPrimitive(node)) {
      if (isNarrowerThan(checker.getTypeAtLocation(node), checker.getContextualType(node), node)) {
        return true;
      }
      if (isFreed(node)) return true;
      if ((isHidden(node) || isSettingUntyped(node) || isWidened(node)) && isHoldingObject(node)) {
        return true;
      }
    }
    return ts.forEachChild(node, isMistyped) === true;
  };

  let isAnyMistyped: boolean | undefined;
  return (node: ts.Expression) => {
    isAnyMistyped ??= files.some(isMistyped);
    return !isAnyMistyped && isPrimitive(node);
  };
};
