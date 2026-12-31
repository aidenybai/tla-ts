import ts from "@typescript/typescript6";
import {
  getAnyFunction,
  getPassedParameters,
  getReturned,
  isDualCall,
  isGlobalType,
  isTypeReference,
  MUTATING_METHODS,
  skipCasts,
} from "../context";
import { isOwningThis, isWritten } from "./lowered-instance";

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

interface NamedPair {
  left: number | undefined;
  right: number;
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

const getCastValue = (node: ts.Node): ts.Node =>
  ts.isNonNullExpression(node.parent) ||
  ts.isParenthesizedExpression(node.parent) ||
  ts.isAsExpression(node.parent)
    ? getCastValue(node.parent)
    : node;

const getReadPath = (value: ts.Node): ts.Node =>
  (ts.isPropertyAccessExpression(value.parent) || ts.isElementAccessExpression(value.parent)) &&
  value.parent.expression === value
    ? getReadPath(getCastValue(value.parent))
    : value;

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
  const isUsed = (isNamed: (node: ts.Node) => boolean, isFunction: boolean) => {
    const findUse = (node: ts.Node): ts.Node | undefined => {
      if (!isNamed(node)) return ts.forEachChild(node, findUse);
      const value = getCastValue(node);
      const path = getReadPath(value);
      const isOnlyRead = isFunction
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
      isUsed((node) => ts.isIdentifier(node) && called.getSymbol(node) === symbol, isFunction)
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
    receiver !== undefined && isUsed((node) => node.kind === ts.SyntaxKind.ThisKeyword, false);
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

interface InnerPlace {
  type: ts.Type;
  holdsMany: boolean;
  canRepeat: boolean;
}

const listObjects = (type: ts.Type, checker: ts.TypeChecker) =>
  getMembers(checker.getBaseConstraintOfType(type) ?? type).filter(
    (member) =>
      isObject(member) &&
      checker.getSignaturesOfType(member, ts.SignatureKind.Call).length === 0 &&
      !isGlobalType(checker, member, ["Function"]),
  );

const listInnerPlaces = (type: ts.Type, checker: ts.TypeChecker): InnerPlace[] => {
  const isMap = isGlobalType(checker, type, ["Map", "ReadonlyMap"]);
  const isSet = isGlobalType(checker, type, ["Set", "ReadonlySet"]);
  if (isMap || isSet || checker.isTupleType(type) || checker.isArrayType(type)) {
    const elements = isTypeReference(type) ? checker.getTypeArguments(type) : [];
    return elements.map((element, index) => ({
      type: element,
      holdsMany: !checker.isTupleType(type),
      canRepeat: !isSet && !(isMap && index === 0),
    }));
  }
  return [
    ...checker.getPropertiesOfType(type).map((property) => ({
      type: checker.getTypeOfSymbol(property),
      holdsMany: false,
      canRepeat: false,
    })),
    ...checker
      .getIndexInfosOfType(type)
      .map((index) => ({ type: index.type, holdsMany: true, canRepeat: true })),
  ];
};

interface HeldType {
  type: ts.Type;
  holder: HeldType | undefined;
}

const MAX_SAME_HOLDERS = 5;

const growsWithoutEnd = (type: ts.Type, checker: ts.TypeChecker): boolean => {
  const getDeclared = (held: ts.Type) => (isTypeReference(held) ? held.target : held.symbol);
  const found: HeldType[] = listObjects(type, checker).map((member) => ({
    type: member,
    holder: undefined,
  }));
  const reached = new Set(found.map((held) => held.type));
  for (const holder of found) {
    for (const place of listInnerPlaces(holder.type, checker)) {
      for (const member of listObjects(place.type, checker)) {
        if (reached.has(member)) continue;
        let sameCount = 0;
        let outer: HeldType | undefined = holder;
        while (outer !== undefined) {
          if (getDeclared(outer.type) === getDeclared(member)) sameCount++;
          outer = outer.holder;
        }
        if (sameCount === MAX_SAME_HOLDERS) return true;
        reached.add(member);
        found.push({ type: member, holder });
      }
    }
  }
  return false;
};

const listReached = (types: readonly ts.Type[], checker: ts.TypeChecker) => {
  const reached = new Set(types.flatMap((type) => listObjects(type, checker)));
  for (const holder of reached) {
    for (const place of listInnerPlaces(holder, checker)) {
      for (const member of listObjects(place.type, checker)) reached.add(member);
    }
  }
  return [...reached];
};

const listNested = (type: ts.Type, checker: ts.TypeChecker) =>
  listReached(
    listObjects(type, checker).flatMap((holder) =>
      listInnerPlaces(holder, checker).map((place) => place.type),
    ),
    checker,
  );

const canMeet = (
  left: readonly ts.Type[],
  right: readonly ts.Type[],
  checker: ts.TypeChecker,
): boolean =>
  left.some((leftType) =>
    right.some(
      (rightType) =>
        checker.isTypeAssignableTo(leftType, rightType) ||
        checker.isTypeAssignableTo(rightType, leftType),
    ),
  );

const canHoldOneObjectTwice = (type: ts.Type, checker: ts.TypeChecker) =>
  listReached([type], checker).some((holder) => {
    const places = listInnerPlaces(holder, checker);
    return places.some(
      (place, position) =>
        (place.holdsMany &&
          (place.canRepeat ? listReached([place.type], checker) : listNested(place.type, checker))
            .length > 0) ||
        places
          .slice(position + 1)
          .some((other) =>
            canMeet(
              listReached([place.type], checker),
              listReached([other.type], checker),
              checker,
            ),
          ),
    );
  });

const EQUALITY_OPERATORS = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

const COLLECTIONS = ["Array", "Map", "Set", "WeakMap", "WeakSet"];

const getThisOwner = (node: ts.Node): ts.Node =>
  node.parent === undefined || isOwningThis(node) ? node : getThisOwner(node.parent);

const readImplementation = (
  value: ts.Node,
  called: SharingFunction,
  read: readonly ts.Node[] = [],
): ts.Node | undefined => {
  if (!ts.isExpression(value) || read.includes(value)) return undefined;
  const node = skipCasts(value);
  if (isDualCall(node)) return readImplementation(node.arguments[1], called, [...read, value]);
  const name = ts.isPropertyAccessExpression(node) ? node.name : node;
  const symbol = ts.isIdentifier(name) ? called.getSymbol(name) : undefined;
  const target =
    symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
      ? called.checker.getAliasedSymbol(symbol)
      : symbol;
  const declarations = target?.declarations ?? [];
  const declared = [node, ...declarations].map(getAnyFunction);
  const found = declared.find((candidate) => candidate?.body !== undefined);
  const variable = declarations.find(ts.isVariableDeclaration);
  return (
    found ??
    (variable?.initializer === undefined
      ? undefined
      : readImplementation(variable.initializer, called, [...read, value]))
  );
};

export const usesPairItself = (called: SharingFunction, pair: NamedPair): boolean => {
  const checker = called.checker;
  const getSymbol = called.getSymbol;
  const implementation = ts.isFunctionLike(called.body.parent)
    ? called.body.parent
    : readImplementation(called.body, called);
  if (implementation === undefined || !ts.isFunctionLike(implementation)) return false;
  const thisOwner = getThisOwner(implementation);
  const parameters = getPassedParameters(implementation);
  const readSymbol = (index: number) => {
    const name = parameters.at(index)?.name;
    return name !== undefined && ts.isIdentifier(name) ? getSymbol(name) : undefined;
  };
  const right = readSymbol(pair.right);
  const left = pair.left === undefined ? undefined : readSymbol(pair.left);
  const isNamed = (node: ts.Node, symbol: ts.Symbol | undefined) =>
    symbol !== undefined && ts.isIdentifier(node) && getSymbol(node) === symbol;
  const isRight = (node: ts.Node) => isNamed(node, right);
  const isLeft = (node: ts.Node) =>
    pair.left === undefined
      ? node.kind === ts.SyntaxKind.ThisKeyword && getThisOwner(node) === thisOwner
      : isNamed(node, left);
  const isCompared = (first: ts.Expression, second: ts.Expression) => {
    const firstValue = skipCasts(first);
    const secondValue = skipCasts(second);
    return (
      (isLeft(firstValue) && isRight(secondValue)) || (isRight(firstValue) && isLeft(secondValue))
    );
  };
  const isChanged = (value: ts.Node) => {
    const path = getReadPath(value);
    if (path === value) return false;
    if (isWritten(path)) return true;
    return (
      ts.isPropertyAccessExpression(path) &&
      MUTATING_METHODS.has(path.name.text) &&
      ts.isCallExpression(path.parent) &&
      path.parent.expression === path &&
      isGlobalType(
        checker,
        checker.getNonNullableType(checker.getTypeAtLocation(path.expression)),
        COLLECTIONS,
      )
    );
  };
  const visit = (node: ts.Node): boolean =>
    (ts.isBinaryExpression(node) &&
      EQUALITY_OPERATORS.has(node.operatorToken.kind) &&
      isCompared(node.left, node.right)) ||
    (ts.isCallExpression(node) &&
      node.arguments.length === 2 &&
      node.expression.getText() === "Object.is" &&
      isCompared(node.arguments[0], node.arguments[1])) ||
    ((isLeft(node) || isRight(node)) && isChanged(getCastValue(node))) ||
    (ts.forEachChild(node, visit) ?? false);
  return visit(implementation);
};

const isReassigned = (declaration: ts.Node, symbol: ts.Symbol, getSymbol: GetSymbol) => {
  const visit = (node: ts.Node): boolean =>
    ts.isIdentifier(node)
      ? isWritten(node) && getSymbol(node) === symbol
      : (ts.forEachChild(node, visit) ?? false);
  return visit(declaration.getSourceFile());
};

const readCalledFunction = (node: ts.Expression, getSymbol: GetSymbol) => {
  const callee = skipCasts(node);
  const symbol = ts.isIdentifier(callee) ? getSymbol(callee) : undefined;
  const bodies = (symbol?.declarations ?? []).filter(
    (declaration) => !ts.isFunctionDeclaration(declaration) || declaration.body !== undefined,
  );
  const declaration = bodies.length === 1 ? bodies[0] : undefined;
  if (symbol === undefined || declaration === undefined) return undefined;
  const isFixed = ts.isVariableDeclaration(declaration)
    ? (declaration.parent.flags & ts.NodeFlags.Const) !== 0
    : ts.isFunctionDeclaration(declaration) && !isReassigned(declaration, symbol, getSymbol);
  return isFixed ? getAnyFunction(declaration) : undefined;
};

const readsArguments = (node: ts.Node): boolean =>
  (ts.isIdentifier(node) && node.text === "arguments") ||
  (ts.forEachChild(node, readsArguments) ?? false);

interface FollowedParameter {
  node: ts.ParameterDeclaration;
  isNested: boolean;
}

const canSeeSharing = (called: SharingFunction, index: number): boolean => {
  const checker = called.checker;
  const getSymbol = called.getSymbol;
  const followed: FollowedParameter[] = [];
  const follow = (caller: ts.Node, position: number, isNested: boolean): boolean => {
    const node = ts.isFunctionLike(caller) ? getPassedParameters(caller).at(position) : undefined;
    if (readsArguments(caller)) return false;
    if (node === undefined) {
      return (
        ts.isFunctionLike(caller) &&
        getPassedParameters(caller).at(-1)?.dotDotDotToken === undefined
      );
    }
    const isHelper = followed.length > 0;
    if (!ts.isIdentifier(node.name) || (isHelper && node.dotDotDotToken !== undefined)) {
      return false;
    }
    if (!followed.some((entry) => entry.node === node && entry.isNested === isNested)) {
      followed.push({ node, isNested });
    }
    return true;
  };
  const isSeen = (parameter: FollowedParameter) => {
    const symbol = getSymbol(parameter.node.name);
    const visit = (node: ts.Node): boolean => {
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return false;
      if (!ts.isIdentifier(node) || node === parameter.node.name || getSymbol(node) !== symbol) {
        return ts.forEachChild(node, visit) ?? false;
      }
      let path = getCastValue(node);
      let isNested = parameter.isNested;
      while (
        mayBeObject(checker.getTypeAtLocation(path)) &&
        (ts.isPropertyAccessExpression(path.parent) || ts.isElementAccessExpression(path.parent)) &&
        path.parent.expression === path
      ) {
        path = getCastValue(path.parent);
        isNested = true;
      }
      if (isWritten(path)) return true;
      if (!mayBeObject(checker.getTypeAtLocation(path))) return false;
      const user = path.parent;
      if (ts.isBinaryExpression(user) && EQUALITY_OPERATORS.has(user.operatorToken.kind)) {
        const other = user.left === path ? user.right : user.left;
        return isNested && mayBeObject(checker.getTypeAtLocation(other));
      }
      const position = ts.isCallExpression(user)
        ? user.arguments.findIndex((argument) => argument === path)
        : -1;
      if (
        !ts.isCallExpression(user) ||
        position === -1 ||
        user.arguments.slice(0, position).some(ts.isSpreadElement)
      ) {
        return true;
      }
      const callee = readCalledFunction(user.expression, getSymbol);
      return callee === undefined || !follow(callee, position, isNested);
    };
    return visit(parameter.node.parent);
  };
  if (!follow(called.body.parent, index, false)) return true;
  for (const parameter of followed) if (isSeen(parameter)) return true;
  return false;
};

export const canNestOneObjectTwice = (called: SharingFunction): boolean => {
  const checker = called.checker;
  if (called.parameters.some((parameter) => growsWithoutEnd(parameter.type, checker))) {
    return called.parameters.some((_parameter, index) => canSeeSharing(called, index));
  }
  const taken = called.parameters.map((parameter, index) => ({
    index,
    all: listReached([parameter.type], checker),
    nested: listNested(parameter.type, checker),
  }));
  return taken.some(
    (left, position) =>
      (canHoldOneObjectTwice(called.parameters[left.index].type, checker) &&
        canSeeSharing(called, left.index)) ||
      taken
        .slice(position + 1)
        .some(
          (right) =>
            (canMeet(left.nested, right.all, checker) ||
              canMeet(left.all, right.nested, checker)) &&
            (canSeeSharing(called, left.index) || canSeeSharing(called, right.index)),
        ),
  );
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
