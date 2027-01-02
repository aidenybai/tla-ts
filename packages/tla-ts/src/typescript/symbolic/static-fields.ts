import ts from "@typescript/typescript6";
import { isTypeReference, skipCasts } from "../context";
import { findTakenKey, getClass } from "./builtin-uses";
import { getBase } from "./known-effects";
import { isLibraryNode, isOfProgram } from "./class-members";
import { createMakerFinder } from "./makers";
import { isMemberAccess } from "./skipped-writes";
import {
  getOutermostCast,
  getReadKey,
  getWrittenTarget,
  isAssignmentTarget,
  isCalled,
  isPrimitiveType,
  type FieldAccess,
  type NamedState,
  type StateUse,
} from "./read-state";

type UseKind = "read" | "write" | "open";

const READING_METHODS = new Set([
  "at",
  "concat",
  "entries",
  "get",
  "has",
  "includes",
  "indexOf",
  "join",
  "keys",
  "lastIndexOf",
  "slice",
  "toReversed",
  "toSorted",
  "toString",
  "values",
]);

const WRITING_METHODS = new Set([
  "add",
  "clear",
  "delete",
  "pop",
  "push",
  "reverse",
  "set",
  "shift",
  "sort",
  "splice",
  "unshift",
]);

const CALLBACK_METHODS = new Map([
  ["every", 2],
  ["filter", 2],
  ["find", 2],
  ["findIndex", 2],
  ["findLast", 2],
  ["findLastIndex", 2],
  ["flatMap", 2],
  ["forEach", 2],
  ["map", 2],
  ["reduce", 3],
  ["reduceRight", 3],
  ["some", 2],
]);

const isUnusedResult = (node: ts.Node) =>
  ts.isExpressionStatement(node.parent) || ts.isVoidExpression(node.parent);

const isMaybeBelow = (owner: ts.ClassLikeDeclaration, parent: ts.Node, checker: ts.TypeChecker) => {
  const seen = new Set<ts.Node>([owner]);
  for (let base = getBase(owner); base !== undefined;) {
    const above = ts.isIdentifier(base) ? getClass(base, checker) : undefined;
    if (above === undefined || !ts.isClassLike(above) || seen.has(above)) return true;
    if (above === parent) return true;
    seen.add(above);
    base = getBase(above);
  }
  return false;
};

/** Creates the check whether an access names a field of another object than the class with the static field. */
export const createApartCheck = (files: readonly ts.SourceFile[], checker: ts.TypeChecker) => {
  const findMaker = createMakerFinder(
    files,
    checker,
    (node) => findTakenKey(node, checker) !== undefined,
  );
  return (access: FieldAccess) => {
    if (ts.isPrivateIdentifier(access.field.name) || !isMemberAccess(access.node)) return false;
    const made = findMaker(access.node.expression);
    if (made === undefined || made.kind === "object") return made !== undefined;
    if (made.node === access.field.parent) return false;
    return !ts.isClassLike(made.node) || !isMaybeBelow(made.node, access.field.parent, checker);
  };
};

export const createFieldFinder = (checker: ts.TypeChecker) => {
  const isPrimitive = (node: ts.Node) => isPrimitiveType(checker.getTypeAtLocation(node));

  const isHoldingPrimitives = (node: ts.Node) => {
    const type = checker.getTypeAtLocation(node);
    return isTypeReference(type) && checker.getTypeArguments(type).every(isPrimitiveType);
  };

  const isData = (type: ts.Type, depth = 0): boolean =>
    isPrimitiveType(type) ||
    (depth < MOST_NESTED &&
      (checker.isArrayLikeType(type)
        ? isTypeReference(type) &&
          checker.getTypeArguments(type).every((element) => isData(element, depth + 1))
        : (type.flags & ts.TypeFlags.Object) !== 0 &&
          type.getCallSignatures().length === 0 &&
          checker
            .getPropertiesOfType(type)
            .every(
              (property) =>
                (property.flags & ts.SymbolFlags.Accessor) === 0 &&
                isData(checker.getTypeOfSymbol(property), depth + 1),
            )));

  const isFresh = (value: ts.Expression): boolean => {
    const node = skipCasts(value);
    if (isPrimitive(node)) return true;
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.every((element) =>
        ts.isSpreadElement(element) ? isHoldingPrimitives(element.expression) : isFresh(element),
      );
    }
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.every(
        (property) => ts.isPropertyAssignment(property) && isFresh(property.initializer),
      );
    }
    return (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ["Array", "Map", "Set", "WeakMap", "WeakSet"].includes(node.expression.text) &&
      (node.arguments ?? []).every(isFresh)
    );
  };

  const isInlineCallback = (node: ts.Node, count: number) =>
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    node.parameters.length <= count &&
    node.parameters.every((parameter) => parameter.dotDotDotToken === undefined) &&
    ts.isArrowFunction(node);

  const readCall = (call: ts.CallExpression, held: ts.Node, name: string): UseKind => {
    const method = ts.isPropertyAccessExpression(call.expression)
      ? checker.getSymbolAtLocation(call.expression.name)
      : undefined;
    if (method?.declarations?.every(isLibraryNode) !== true) return "open";
    const isSettled = isPrimitive(call) || isUnusedResult(getOutermostCast(call));
    if (WRITING_METHODS.has(name)) {
      return isSettled && call.arguments.every(isFresh) ? "write" : "open";
    }
    const count = CALLBACK_METHODS.get(name);
    if (count !== undefined) {
      return isHoldingPrimitives(held) && isInlineCallback(call.arguments[0], count)
        ? "read"
        : "open";
    }
    return READING_METHODS.has(name) && (isSettled || isHoldingPrimitives(held)) ? "read" : "open";
  };

  const findDirectUse = (node: ts.Node): UseKind | undefined => {
    const user = node.parent;
    if (getWrittenTarget(user) === node) {
      const isValueFresh =
        !isAssignmentTarget(node) || (ts.isBinaryExpression(user) && isFresh(user.right));
      return isValueFresh || isPrimitive(node) ? "write" : "open";
    }
    if (!isPrimitive(node)) return undefined;
    return isPatternTarget(node) ? "write" : "read";
  };

  const readUse = (access: ts.Node): UseKind => {
    let node = getOutermostCast(access);
    let direct = findDirectUse(node);
    while (direct === undefined && isHolder(node) && !isCalled(getOutermostCast(node.parent))) {
      node = getOutermostCast(node.parent);
      direct = findDirectUse(node);
    }
    if (direct !== undefined) return direct;
    const user = node.parent;
    if (isHolder(node)) {
      const member = getOutermostCast(user);
      const key = getReadKey(node);
      return ts.isCallExpression(member.parent) && key !== undefined
        ? readCall(member.parent, node, key)
        : "open";
    }
    if (ts.isSpreadElement(user) || (ts.isForOfStatement(user) && user.expression === node)) {
      return isHoldingPrimitives(node) ? "read" : "open";
    }
    if (ts.isCallExpression(user) && user.arguments[0] === node && user.arguments.length === 1) {
      const name = user.expression.getText();
      if (
        name === "Array.isArray" ||
        (COPIERS.has(name) && isData(checker.getTypeAtLocation(node))) ||
        (LISTERS.has(name) && isHoldingPrimitives(node))
      ) {
        return "read";
      }
    }
    return ts.isTypeOfExpression(user) ||
      (ts.isTemplateSpan(user) && isData(checker.getTypeAtLocation(node))) ||
      (ts.isPrefixUnaryExpression(user) && user.operator === ts.SyntaxKind.ExclamationToken) ||
      (ts.isForInStatement(user) && user.expression === node) ||
      (ts.isBinaryExpression(user) && COMPARISONS.has(user.operatorToken.kind))
      ? "read"
      : "open";
  };

  const isVariableRead = (state: NamedState) =>
    state.node !== undefined && readUse(state.node) === "read";

  const isWritingState = (code: StateUse) =>
    code.isLiveWriting ||
    code.states.some((state) => state.isWritten) ||
    code.fields.some((access) => access.isLive && readUse(access.node) !== "read");

  const isOwner = (field: ts.PropertyDeclaration) => (owner: ts.ClassLikeDeclaration | undefined) =>
    owner === undefined || owner === field.parent || isMaybeBelow(owner, field.parent, checker);

  const findChangedField = (
    claims: StateUse,
    modelled: readonly StateUse[],
    code: StateUse,
    whole: StateUse,
  ) => {
    const isNaming = (access: FieldAccess) =>
      !access.isByKey || [...whole.shown, ...whole.stored].some(isOwner(access.field));
    const used = [claims, ...modelled.filter(isWritingState)];
    const related = new Set(
      used
        .flatMap((use) => use.fields.filter((access) => access.isLive && isNaming(access)))
        .map((access) => access.field),
    );
    const variables = used.flatMap((use) => use.states);
    const isClosed = (declaration: ts.Declaration, uses: readonly ts.Node[]) =>
      (ts.isPropertyDeclaration(declaration) || ts.isVariableDeclaration(declaration)) &&
      (declaration.initializer === undefined || isFresh(declaration.initializer)) &&
      uses.every((node) => readUse(node) !== "open");
    const isFieldClosed = (field: ts.PropertyDeclaration) =>
      isPrimitive(field) ||
      isClosed(
        field,
        whole.fields
          .filter((access) => access.field === field && access.isLive && isNaming(access))
          .map((access) => access.node),
      );
    const isVariableClosed = (declaration: ts.Declaration) =>
      isClosed(
        declaration,
        whole.states.flatMap((state) =>
          state.declaration === declaration && state.node !== undefined ? [state.node] : [],
        ),
      );
    const isForeign = (state: NamedState) =>
      state.name === "globalThis" ||
      state.declaration?.getSourceFile().isDeclarationFile === true ||
      (state.node !== undefined &&
        ts.isIdentifier(state.node) &&
        !isOfProgram(state.node, checker)) ||
      (state.node !== undefined && isPackageLoad(state.node.parent));
    const changed = code.states.filter(
      (state) =>
        !isForeign(state) &&
        (state.kind === "primitive"
          ? state.isWritten
          : state.kind === "object" && !isVariableRead(state)),
    );
    const isOpening = changed.some(
      (state) =>
        state.kind === "object" && (state.node === undefined || readUse(state.node) === "open"),
    );
    const shown = isOpening ? [...code.shown, ...whole.shown, ...whole.stored] : code.shown;
    const isShown = (field: ts.PropertyDeclaration) => shown.some(isOwner(field));
    const isChangingVariable = changed.some(
      (state) =>
        variables.some((other) => other.declaration === state.declaration) ||
        (state.kind === "object" &&
          variables.some((other) => other.kind === "object") &&
          (state.declaration === undefined || !isVariableClosed(state.declaration))),
    );
    const isChanged = (field: ts.PropertyDeclaration) =>
      isChangingVariable ||
      (isShown(field) && !ts.isPrivateIdentifier(field.name)) ||
      (!isFieldClosed(field) && (code.isLiveWriting || isOpening)) ||
      (isShown(field) || isOpening ? whole : code).fields.some(
        (access) =>
          access.field === field &&
          (access.isLive || isShown(field)) &&
          isNaming(access) &&
          readUse(access.node) !== "read",
      );
    return claims.fields.some((access) => access.isLive && isNaming(access))
      ? [...related].find(isChanged)
      : undefined;
  };

  return findChangedField;
};

const isPackageLoad = (call: ts.Node) =>
  ts.isCallExpression(call) &&
  call.arguments.length > 0 &&
  ts.isStringLiteralLike(call.arguments[0]) &&
  !call.arguments[0].text.startsWith(".");

const MOST_NESTED = 5;

const COPIERS = new Set(["JSON.stringify", "Object.keys", "String", "structuredClone"]);

const LISTERS = new Set(["Array.from", "Object.entries", "Object.values"]);

const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);
const isHolder = (node: ts.Node) =>
  (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent)) &&
  node.parent.expression === node;

const isPatternPart = (node: ts.Node) =>
  ts.isArrayLiteralExpression(node.parent) ||
  ts.isObjectLiteralExpression(node.parent) ||
  ts.isSpreadElement(node.parent) ||
  ts.isSpreadAssignment(node.parent) ||
  (ts.isPropertyAssignment(node.parent) && node.parent.initializer === node);

const isPatternTarget = (node: ts.Node) => {
  let target = node;
  while (isPatternPart(target)) target = target.parent;
  const user = target.parent;
  const isLoopTarget =
    (ts.isForOfStatement(user) || ts.isForInStatement(user)) && user.initializer === target;
  return isLoopTarget || getWrittenTarget(user) === target;
};
