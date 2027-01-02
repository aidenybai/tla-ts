import ts from "@typescript/typescript6";
import { getFunction, getReturned, skipCasts } from "../context";
import { getValueSymbol } from "../proof-translate";
import { isHelper, isHelperCall, isStatic } from "./read-state";

const PRIMITIVES =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.VoidLike |
  ts.TypeFlags.Null |
  ts.TypeFlags.Never;

interface Place {
  type: ts.Type;
  /** Whether the program fills the place, and not the caller. */
  isGiven: boolean;
  /** Whether a constructor makes the value, which then has no other class. */
  isMade?: boolean;
}

/** Creates the check whether the program's own code may give a value a type that the value doesn't have. */
export const createCastSearch = (checker: ts.TypeChecker, files: readonly ts.SourceFile[]) => {
  let answer: boolean | undefined;

  const isCast = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword || ts.isTypePredicateNode(node)) return true;
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      return (
        !ts.isConstTypeReference(node.type) &&
        !checker.isTypeAssignableTo(
          checker.getTypeAtLocation(node.expression),
          checker.getTypeAtLocation(node.type),
        )
      );
    }
    return (
      ts.isExpression(node) &&
      !ts.isPrivateIdentifier(node) &&
      (checker.getTypeAtLocation(node).flags & ts.TypeFlags.Any) !== 0
    );
  };

  const findCast = () => {
    if (files.some((file) => /@ts-(?:expect-error|ignore|nocheck)/.test(file.text))) return true;
    const pending: ts.Node[] = [...files];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (isHelper(node) || isHelperCall(node)) continue;
      if (isCast(node)) return true;
      ts.forEachChild(node, (child) => void pending.push(child));
    }
    return false;
  };

  return () => {
    answer ??= findCast();
    return answer;
  };
};

/** Creates the check whether a caller can hold an instance of a class, going by the types of the exports. */
export const createClassReach = (
  checker: ts.TypeChecker,
  files: readonly ts.SourceFile[],
  isClaim: (declaration: ts.Declaration) => boolean,
) => {
  const answers = new Map<ts.ClassLikeDeclaration, boolean>();

  const listExports = () =>
    files.flatMap((file) => {
      const symbol = checker.getSymbolAtLocation(file);
      return (symbol === undefined ? [] : checker.getExportsOfModule(symbol)).flatMap((held) => {
        const value = getValueSymbol(checker, held);
        return value === undefined || value.declarations?.some(isClaim) === true ? [] : [value];
      });
    });

  const listResults = (signature: ts.Signature) => {
    const result = signature.getReturnType();
    const isOpen = (result.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
    const body = getFunction(signature.declaration)?.body;
    return isOpen && body !== undefined
      ? getReturned(body).map((returned) => checker.getTypeAtLocation(skipCasts(returned)))
      : [result];
  };

  const listParts = (place: Place): Place[] => {
    const type = place.type;
    if (type.isUnionOrIntersection()) {
      return type.types.map((member) => ({ type: member, isGiven: place.isGiven }));
    }
    const signatures = [
      ...type.getCallSignatures().map((signature) => ({ signature, isMade: false })),
      ...type.getConstructSignatures().map((signature) => ({ signature, isMade: true })),
    ];
    const members = [
      ...type.getProperties().map((property) => checker.getTypeOfSymbol(property)),
      ...checker.getIndexInfosOfType(type).map((info) => info.type),
    ];
    return [
      ...members.map((member) => ({ type: member, isGiven: true })),
      ...signatures.flatMap((one) => [
        ...listResults(one.signature).map((result) => ({
          type: result,
          isGiven: place.isGiven,
          isMade: one.isMade,
        })),
        ...one.signature.getParameters().map((parameter) => ({
          type: checker.getTypeOfSymbol(parameter),
          isGiven: !place.isGiven,
        })),
      ]),
    ];
  };

  const isMade = (declaration: ts.ClassLikeDeclaration) => {
    const name = declaration.name;
    const symbol = name && checker.getSymbolAtLocation(name);
    if (ts.isClassExpression(declaration) || symbol === undefined) return true;
    const statics = new Set(
      declaration.members.flatMap((member) =>
        isStatic(member) && member.name !== undefined && ts.isIdentifier(member.name)
          ? [member.name.text]
          : [],
      ),
    );
    const isInStatic = (node: ts.Node) => {
      const member = ts.findAncestor(node, (outer) => outer.parent === declaration);
      return (
        member !== undefined &&
        ts.isClassElement(member) &&
        (ts.isClassStaticBlockDeclaration(member) || isStatic(member))
      );
    };
    const isClassItself = (node: ts.Node) =>
      ts.isIdentifier(node)
        ? node !== name && node.text === name?.text && checker.getSymbolAtLocation(node) === symbol
        : node.kind === ts.SyntaxKind.ThisKeyword && isInStatic(node);
    const isHarmless = (node: ts.Node) => {
      const user = node.parent;
      return ts.isPropertyAccessExpression(user)
        ? user.expression === node && statics.has(user.name.text)
        : ts.isBinaryExpression(user) &&
            user.right === node &&
            user.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword;
    };
    const pending: ts.Node[] = [...files];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) continue;
      if (isClassItself(node) && !isHarmless(node)) return true;
      pending.push(...node.getChildren());
    }
    return false;
  };

  const findReach = (declaration: ts.ClassLikeDeclaration) => {
    const own = checker.getTypeAtLocation(declaration);
    const symbol = own.getSymbol();
    const exported = listExports();
    if (symbol === undefined || exported.includes(symbol)) return true;
    if (!isMade(declaration)) return false;
    const seen = [new Set<ts.Type>(), new Set<ts.Type>()];
    const waiting = exported.map((one): Place => ({
      type: checker.getTypeOfSymbol(one),
      isGiven: true,
    }));
    for (let place = waiting.pop(); place !== undefined; place = waiting.pop()) {
      const known = seen[Number(place.isGiven)];
      if ((place.type.flags & PRIMITIVES) !== 0 || known.has(place.type)) continue;
      known.add(place.type);
      const isHolding =
        checker.isTypeAssignableTo(place.type, own) ||
        (place.isMade !== true && checker.isTypeAssignableTo(own, place.type));
      if (place.isGiven && isHolding) return true;
      waiting.push(...listParts(place));
    }
    return false;
  };

  return (declaration: ts.ClassLikeDeclaration) => {
    const answer = answers.get(declaration) ?? findReach(declaration);
    answers.set(declaration, answer);
    return answer;
  };
};
