import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isLocalsTypeNode } from "../spec/locals";
import { GLOBAL_OBJECTS } from "../spec/replaced-builtins";
import { isLibraryNode } from "./class-members";
import { getOutermostCast, getWrittenTarget } from "./written-targets";

const Kind = ts.SyntaxKind;

const CONVERSIONS = new Set(["BigInt", "Boolean", "Number", "String", "parseFloat", "parseInt"]);

const PATH_NAMES = new Set(["__proto__", "constructor", "getPrototypeOf", "prototype"]);

const CODE_NAMES = new Set(["Function", "__defineGetter__", "__defineSetter__", "eval"]);

const CONVERTING_METHODS = new Set(["every", "filter", "map", "some"]);

const FUNCTION_CALLERS = new Set(["apply", "bind", "call"]);

const PLAIN_FIELDS = new Set(["length", "name"]);

const OBJECT_WRITERS = new Set([
  "apply",
  "assign",
  "construct",
  "defineProperties",
  "defineProperty",
  "deleteProperty",
  "set",
  "setPrototypeOf",
]);

const LIST_WRITERS = new Set([
  "copyWithin",
  "fill",
  "pop",
  "push",
  "reverse",
  "shift",
  "sort",
  "splice",
  "unshift",
]);

const TESTS = new Set([
  Kind.EqualsEqualsEqualsToken,
  Kind.EqualsEqualsToken,
  Kind.ExclamationEqualsEqualsToken,
  Kind.ExclamationEqualsToken,
  Kind.InKeyword,
  Kind.InstanceOfKeyword,
]);

type Member = ts.PropertyAccessExpression | ts.ElementAccessExpression;

const isMember = (node: ts.Node): node is Member =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

const getMemberName = (node: ts.Node) => {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
    ? node.argumentExpression.text
    : undefined;
};

const isLanguageNode = (node: ts.Node) =>
  /(?:^|\/)lib\.es[\w.]*d\.ts$/.test(node.getSourceFile().fileName);

const isCallee = (node: ts.Node) =>
  (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent)) &&
  node.parent.expression === node;

const isTested = (node: ts.Node) =>
  ts.isTypeOfExpression(node.parent) ||
  ts.isPrefixUnaryExpression(node.parent) ||
  (ts.isBinaryExpression(node.parent) && TESTS.has(node.parent.operatorToken.kind));

const isRead = (node: ts.Node) =>
  ts.isVariableDeclaration(node.parent) &&
  node.parent.initializer === node &&
  ts.isObjectBindingPattern(node.parent.name);

const isMethodRead = (prototype: ts.Node, outer: ts.Node) => {
  if (getMemberName(prototype) !== "prototype") return false;
  if (outer === getOutermostCast(prototype)) return isRead(outer);
  const name = ts.isExpression(outer) ? getMemberName(skipCasts(outer)) : undefined;
  return (
    name !== undefined &&
    !PATH_NAMES.has(name) &&
    ts.isVariableDeclaration(outer.parent) &&
    ts.isIdentifier(outer.parent.name)
  );
};

const isWritten = (node: ts.Node): boolean => {
  const user = node.parent;
  if (
    getWrittenTarget(user) === node ||
    ((ts.isForOfStatement(user) || ts.isForInStatement(user)) && user.initializer === node)
  ) {
    return true;
  }
  return (
    (ts.isArrayLiteralExpression(user) ||
      ts.isObjectLiteralExpression(user) ||
      ts.isPropertyAssignment(user) ||
      ts.isSpreadAssignment(user) ||
      ts.isSpreadElement(user)) &&
    isWritten(user)
  );
};

const isConst = (node: ts.Declaration) =>
  (ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const) !== 0;

const isNew = (node: ts.Expression): boolean =>
  ts.isObjectLiteralExpression(node) ||
  ts.isArrayLiteralExpression(node) ||
  (ts.isCallExpression(node) && node.expression.getText() === "Object.create");

const getLastMember = (node: ts.Node): ts.Node => {
  const held = getOutermostCast(node);
  const member = held.parent;
  if (!isMember(member) || member.expression !== held) return held;
  const callee = getOutermostCast(member);
  return getMemberName(member) === "valueOf" && isCallee(callee)
    ? getLastMember(callee.parent)
    : getLastMember(member);
};

const isConverting = (node: ts.Node) => {
  if (!ts.isCallExpression(node.parent)) return false;
  const name = getMemberName(skipCasts(node.parent.expression));
  return name !== undefined && CONVERTING_METHODS.has(name);
};

const isMemberName = (node: ts.Node) =>
  (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
  (ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node);

/** Looks for code that holds a builtin such as `Math` and writes into an object that could be it. */
export const createBuiltinUse = (checker: ts.TypeChecker, files: readonly ts.SourceFile[]) => {
  let isHolding = false;
  let isWriting = false;

  const isProgramFunction = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return true;
    const declaration = ts.isIdentifier(node)
      ? getValueSymbol(checker, node)?.valueDeclaration
      : undefined;
    if (declaration === undefined || isLibraryNode(declaration)) return false;
    return (
      ts.isFunctionLike(declaration) ||
      ts.isClassLike(declaration) ||
      (ts.isVariableDeclaration(declaration) &&
        isConst(declaration) &&
        declaration.initializer !== undefined &&
        ts.isFunctionLike(skipCasts(declaration.initializer)))
    );
  };

  const getCalledName = (node: ts.Expression) => {
    if (!ts.isIdentifier(node)) return getMemberName(node);
    const declaration = getValueSymbol(checker, node)?.valueDeclaration;
    if (declaration === undefined || !isConst(declaration)) return undefined;
    if (ts.isVariableDeclaration(declaration)) {
      return declaration.initializer && getMemberName(skipCasts(declaration.initializer));
    }
    if (
      !ts.isBindingElement(declaration) ||
      !ts.isObjectBindingPattern(declaration.parent) ||
      declaration.dotDotDotToken !== undefined ||
      declaration.initializer !== undefined
    ) {
      return undefined;
    }
    const name = declaration.propertyName ?? declaration.name;
    return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined;
  };

  const isProgramPrototype = (node: ts.Node) =>
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "prototype" &&
    isProgramFunction(skipCasts(node.expression));

  const isNewObject = (node: ts.Expression | undefined) => {
    if (node === undefined) return false;
    const held = skipCasts(node);
    if (isProgramFunction(held) || isProgramPrototype(held)) return true;
    if (!ts.isIdentifier(held)) return isNew(held);
    const declaration = getValueSymbol(checker, held)?.valueDeclaration;
    return (
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      isConst(declaration) &&
      declaration.initializer !== undefined &&
      isNew(skipCasts(declaration.initializer))
    );
  };

  const visitTarget = (target: ts.Expression) => {
    const written = skipCasts(target);
    if (ts.isIdentifier(written)) return;
    if (!isMember(written) || !isNewObject(written.expression)) isWriting = true;
  };

  const visitCall = (call: ts.CallExpression) => {
    const callee = skipCasts(call.expression);
    if (!isMember(callee)) return;
    const name = getMemberName(callee);
    const owner = skipCasts(callee.expression);
    const called = getCalledName(owner);
    if (
      name !== undefined && FUNCTION_CALLERS.has(name)
        ? !isProgramFunction(owner) &&
          !isNewObject(call.arguments[0]) &&
          (called === undefined || LIST_WRITERS.has(called) || OBJECT_WRITERS.has(called))
        : (name === undefined || LIST_WRITERS.has(name)) && !isNewObject(owner)
    ) {
      isWriting = true;
    }
  };

  const visitObject = (node: ts.Node) => {
    const held = getOutermostCast(isMemberName(node) ? node.parent : node);
    if (isTested(held)) return;
    const member = held.parent;
    if (!isMember(member) || member.expression !== held) {
      isWriting = true;
      return;
    }
    const name = getMemberName(member);
    if (name !== undefined && !OBJECT_WRITERS.has(name)) return;
    const callee = getOutermostCast(member);
    if (!ts.isCallExpression(callee.parent) || !isNewObject(callee.parent.arguments[0])) {
      isWriting = true;
    }
  };

  const visitPath = (start: ts.Node) => {
    const outer = getLastMember(start);
    const name = ts.isExpression(outer) ? getMemberName(skipCasts(outer)) : undefined;
    const isMethodCall = isCallee(outer) && name !== undefined && name !== "constructor";
    if (isMethodCall && OBJECT_WRITERS.has(name) && !FUNCTION_CALLERS.has(name)) isWriting = true;
    if (isTested(outer) || (isMethodCall && !LIST_WRITERS.has(name))) return;
    if (name !== undefined && PLAIN_FIELDS.has(name) && !isWritten(outer)) return;
    if (isMethodRead(start, outer)) return;
    isHolding = true;
    if (name === "constructor" && !isWritten(outer)) isWriting = true;
  };

  const visitGlobalObject = (node: ts.Node) => {
    const member = getOutermostCast(node).parent;
    const name = getMemberName(member);
    if (name === undefined || GLOBAL_OBJECTS.has(name) || name in globalThis) visitPath(node);
  };

  const visitName = (node: ts.Identifier | ts.StringLiteralLike) => {
    if (ts.isPropertyAssignment(node.parent) && node.parent.name === node) return;
    if (CODE_NAMES.has(node.text)) {
      if (isTested(isMemberName(node) ? getOutermostCast(node.parent) : node)) return;
      isHolding = true;
      isWriting = true;
      return;
    }
    if (node.text === "Object" || node.text === "Reflect") visitObject(node);
    if (!PATH_NAMES.has(node.text)) return;
    if (!isMemberName(node)) {
      isHolding = true;
      if (node.text === "constructor") isWriting = true;
      return;
    }
    if (node.text !== "getPrototypeOf") {
      if (!isProgramPrototype(node.parent)) visitPath(node.parent);
      return;
    }
    const callee = getOutermostCast(node.parent);
    visitPath(isCallee(callee) ? callee.parent : callee);
  };

  const visitBuiltin = (node: ts.Identifier) => {
    const symbol = getValueSymbol(checker, node);
    if (
      symbol?.declarations?.some(isLanguageNode) !== true ||
      (checker.getTypeOfSymbolAtLocation(symbol, node).flags & ts.TypeFlags.Object) === 0 ||
      (isMemberName(node) && ts.isPropertyAccessExpression(node.parent)) ||
      (ts.isBindingElement(node.parent) && node.parent.propertyName === node)
    ) {
      return;
    }
    const outer = getLastMember(node);
    if (
      outer !== getOutermostCast(node)
        ? isWritten(outer)
        : !isCallee(outer) &&
          !isTested(outer) &&
          !isRead(outer) &&
          !ts.isExpressionWithTypeArguments(outer.parent) &&
          !(CONVERSIONS.has(node.text) && isConverting(outer))
    ) {
      isHolding = true;
    }
  };

  const visit = (node: ts.Node) => {
    const target = getWrittenTarget(node);
    if (target !== undefined) visitTarget(target);
    if (
      (ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)
    ) {
      visitTarget(node.initializer);
    }
    if (ts.isCallExpression(node)) visitCall(node);
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) visitName(node);
    if (!ts.isIdentifier(node)) return;
    if (
      GLOBAL_OBJECTS.has(node.text) &&
      !isMemberName(node) &&
      getValueSymbol(checker, node)?.declarations?.every(isLibraryNode) !== false
    ) {
      visitGlobalObject(node);
      return;
    }
    visitBuiltin(node);
  };

  const visitAll = (node: ts.Node) => {
    if (isLocalsTypeNode(node)) return;
    visit(node);
    ts.forEachChild(node, visitAll);
  };

  const isReplacing = (variables: ReadonlySet<ts.Declaration>) => {
    if (!isWriting) return false;
    const visitUses = (node: ts.Node) => {
      if (isHolding || isLocalsTypeNode(node)) return;
      const declaration = ts.isIdentifier(node)
        ? getValueSymbol(checker, node)?.valueDeclaration
        : undefined;
      if (declaration !== undefined && variables.has(declaration)) {
        const statement = ts.findAncestor(node, ts.isStatement);
        if (statement !== undefined) visitAll(statement);
      }
      ts.forEachChild(node, visitUses);
    };
    if (variables.size > 0) for (const file of files) visitUses(file);
    return isHolding;
  };

  return { visit, isReplacing };
};
