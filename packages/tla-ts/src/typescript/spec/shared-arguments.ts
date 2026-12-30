import ts from "@typescript/typescript6";
import { getPassedParameters, getReturned, isGlobalType, skipCasts } from "../context";
import { isWritten } from "./lowered-instance";

interface TakenParameter {
  node: ts.ParameterDeclaration;
  type: ts.Type;
}

type GetSymbol = (node: ts.Node) => ts.Symbol | undefined;

interface SharingFunction {
  parameters: readonly TakenParameter[];
  receiver?: ts.Type;
  body: ts.Node;
  checker: ts.TypeChecker;
  getSymbol: GetSymbol;
}

export interface SharedArgument {
  kept: number;
  dropped: number;
}

interface ArgumentPair {
  left: number;
  right: number;
}

interface FoundSharedArguments {
  shared: SharedArgument[];
  overlapping: ArgumentPair[];
  receivers: number[];
}

const isObject = (type: ts.Type): boolean =>
  type.isIntersection()
    ? type.types.every(isObject)
    : (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive)) !== 0;

const mayBeObject = (type: ts.Type): boolean => {
  if (type.isUnion()) return type.types.some(mayBeObject);
  if (type.isIntersection()) return type.types.every(mayBeObject);
  return (
    isObject(type) ||
    (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Instantiable)) !== 0
  );
};

const getCastValue = (node: ts.Node): ts.Node => {
  let current = node;
  while (
    ts.isNonNullExpression(current.parent) ||
    ts.isParenthesizedExpression(current.parent) ||
    ts.isAsExpression(current.parent)
  )
    current = current.parent;
  return current;
};

const getReadPath = (value: ts.Node): ts.Node => {
  let current = value;
  while (
    (ts.isPropertyAccessExpression(current.parent) ||
      ts.isElementAccessExpression(current.parent)) &&
    current.parent.expression === current
  )
    current = getCastValue(current.parent);
  return current;
};

const getMembers = (type: ts.Type) => (type.isUnion() ? type.types : [type]);

const haveCommonValue = (left: ts.Type, right: ts.Type, checker: ts.TypeChecker) =>
  getMembers(left).some((leftMember) =>
    getMembers(right).some(
      (rightMember) =>
        (mayBeObject(leftMember) && mayBeObject(rightMember)) ||
        checker.isTypeAssignableTo(leftMember, rightMember) ||
        checker.isTypeAssignableTo(rightMember, leftMember),
    ),
  );

const canOneObjectFit = (left: ts.Type, right: ts.Type, checker: ts.TypeChecker) =>
  getMembers(left).some(
    (leftMember) =>
      isObject(leftMember) &&
      getMembers(right).some(
        (rightMember) =>
          isObject(rightMember) &&
          checker.getPropertiesOfType(leftMember).every((property) => {
            const other = checker.getPropertyOfType(rightMember, property.name);
            return (
              other === undefined ||
              haveCommonValue(
                checker.getTypeOfSymbol(property),
                checker.getTypeOfSymbol(other),
                checker,
              )
            );
          }),
      ),
  );

export const findSharedArguments = (called: SharingFunction): FoundSharedArguments => {
  const body = called.body;
  const checker = called.checker;
  const implementation =
    ts.isFunctionLike(body.parent) && "body" in body.parent && body.parent.body === body
      ? getPassedParameters(body.parent)
      : undefined;
  const isUsed = (isNamed: (node: ts.Node) => boolean, options: { isFunction: boolean }) => {
    const findUse = (node: ts.Node): ts.Node | undefined => {
      if (!isNamed(node)) return ts.forEachChild(node, findUse);
      const value = getCastValue(node);
      const path = getReadPath(value);
      const isOnlyRead = options.isFunction
        ? path !== value || (ts.isCallExpression(value.parent) && value.parent.expression === value)
        : !isWritten(path) && !mayBeObject(checker.getTypeAtLocation(path));
      return isOnlyRead ? undefined : node;
    };
    return findUse(body) !== undefined;
  };
  const isParameterUsed = (index: number, isFunction: boolean) => {
    const name = implementation?.at(index)?.name;
    const symbol = name !== undefined && ts.isIdentifier(name) ? called.getSymbol(name) : undefined;
    return (
      symbol === undefined ||
      isUsed((node) => ts.isIdentifier(node) && called.getSymbol(node) === symbol, { isFunction })
    );
  };
  const taken = called.parameters.flatMap((parameter, index) => {
    const listed = checker.getBaseConstraintOfType(parameter.type) ?? parameter.type;
    if (parameter.node.dotDotDotToken !== undefined || !getMembers(listed).some(isObject)) {
      return [];
    }
    const type = checker.getNonNullableType(listed);
    const isFunction =
      checker.getSignaturesOfType(type, ts.SignatureKind.Call).length > 0 ||
      isGlobalType(checker, type, ["Function"]);
    return [
      {
        index,
        type: parameter.type,
        listed,
        isFunction,
        isUsed: isParameterUsed(index, isFunction),
      },
    ];
  });
  const receiver = called.receiver;
  const isReceiverUsed =
    receiver !== undefined &&
    isUsed((node) => node.kind === ts.SyntaxKind.ThisKeyword, { isFunction: false });
  const receivers = taken.flatMap((parameter) =>
    receiver !== undefined &&
    (isReceiverUsed || parameter.isUsed) &&
    checker.isTypeAssignableTo(receiver, parameter.type)
      ? [parameter.index]
      : [],
  );
  const shared: SharedArgument[] = [];
  const overlapping: ArgumentPair[] = [];
  for (const [position, left] of taken.entries()) {
    for (const right of taken.slice(position + 1)) {
      const isShared =
        left.isFunction && right.isFunction
          ? left.isUsed && right.isUsed
          : left.isUsed || right.isUsed;
      if (!isShared) continue;
      if (checker.isTypeAssignableTo(left.type, right.type)) {
        shared.push({ kept: left.index, dropped: right.index });
      } else if (checker.isTypeAssignableTo(right.type, left.type)) {
        shared.push({ kept: right.index, dropped: left.index });
      } else if (
        left.isFunction === right.isFunction &&
        canOneObjectFit(left.listed, right.listed, checker)
      ) {
        overlapping.push({ left: left.index, right: right.index });
      }
    }
  }
  return { shared, overlapping, receivers };
};

export const findAppliedFunction = (node: ts.Node): ts.ArrowFunction | undefined => {
  const applied = ts.isCallExpression(node) ? skipCasts(node.expression) : undefined;
  return applied !== undefined && ts.isArrowFunction(applied)
    ? applied
    : ts.forEachChild(node, findAppliedFunction);
};

const createsObjects = (set: ts.Expression, checker: ts.TypeChecker): boolean => {
  const values = skipCasts(set);
  if (ts.isIdentifier(values) || ts.isPropertyAccessExpression(values)) return false;
  return (
    !ts.isArrayLiteralExpression(values) ||
    values.elements.some((element) =>
      ts.isSpreadElement(element)
        ? createsObjects(element.expression, checker)
        : !ts.isIdentifier(element) &&
          !ts.isPropertyAccessExpression(element) &&
          mayBeObject(checker.getTypeAtLocation(element)),
    )
  );
};

const readListed = (value: ts.Expression, getSymbol: GetSymbol) => {
  const list =
    ts.isElementAccessExpression(value) && ts.isCallExpression(value.expression)
      ? getSymbol(value.expression.expression)?.valueDeclaration
      : undefined;
  return list !== undefined && ts.isFunctionDeclaration(list) && list.body !== undefined
    ? getReturned(list.body).at(0)
    : undefined;
};

const readQuantifier = (
  node: ts.Node,
  getSymbol: GetSymbol,
): { callback: ts.ArrowFunction; sets: (ts.Expression | undefined)[] } | undefined => {
  if (!ts.isCallExpression(node)) return undefined;
  const called = skipCasts(node.expression);
  if (ts.isArrowFunction(called)) {
    return { callback: called, sets: node.arguments.map((value) => readListed(value, getSymbol)) };
  }
  if (!ts.isIdentifier(called) || called.text !== "$tlaForall") return undefined;
  const sets = node.arguments[0];
  const holds = node.arguments[1];
  if (!ts.isArrayLiteralExpression(sets)) return undefined;
  const isMeeting =
    ts.isArrowFunction(holds) && holds.parameters.at(0)?.dotDotDotToken !== undefined;
  const callback = isMeeting ? findAppliedFunction(holds) : skipCasts(holds);
  return callback !== undefined && ts.isArrowFunction(callback)
    ? { callback, sets: [...sets.elements] }
    : undefined;
};

export const findUnsharedValues = (
  node: ts.Node,
  checker: ts.TypeChecker,
  getSymbol: GetSymbol,
): [string, string][] => {
  const found: [string, string][] = [];
  const visit = (inner: ts.Node): void => {
    ts.forEachChild(inner, visit);
    const quantifier = readQuantifier(inner, getSymbol);
    if (quantifier === undefined) return;
    const listed = quantifier.callback.parameters.map((parameter, index) => {
      const set = quantifier.sets.at(index);
      const type =
        set !== undefined && createsObjects(set, checker)
          ? checker.getIndexTypeOfType(checker.getTypeAtLocation(set), ts.IndexKind.Number)
          : undefined;
      return { node: parameter, type: type ?? checker.getUndefinedType() };
    });
    const pairs = findSharedArguments({
      parameters: listed,
      body: quantifier.callback.body,
      checker,
      getSymbol,
    }).shared;
    for (const pair of pairs) {
      const names = [pair.kept, pair.dropped]
        .toSorted((left, right) => left - right)
        .map((index) => listed[index].node.name.getText());
      found.push([names[0], names[1]]);
    }
  };
  visit(node);
  return found;
};
