import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import type { MemberAccess } from "./builtin-uses";
import { getOutermostCast, isConst, isPropertyName } from "./read-state";
import { getKey, isMemberAccess } from "./skipped-writes";
import { isPushed } from "./written-only";

const KEEPING_METHODS = new Set([
  "at",
  "concat",
  "copyWithin",
  "entries",
  "every",
  "fill",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flat",
  "flatMap",
  "forEach",
  "includes",
  "indexOf",
  "join",
  "keys",
  "lastIndexOf",
  "map",
  "push",
  "reduce",
  "reduceRight",
  "reverse",
  "slice",
  "some",
  "sort",
  "toReversed",
  "toSorted",
  "toSpliced",
  "toString",
  "unshift",
  "values",
  "with",
]);

const PUSHING_METHODS = new Set(["push", "unshift"]);

const LIST_RETURNING = new Set(["copyWithin", "fill", "reverse", "sort"]);

const CALLBACK_PARAMETERS = new Map([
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

interface IndirectPush {
  pusher: ts.Expression;
  list: ts.Expression;
  added: readonly ts.Expression[];
  isAdding: boolean;
}

const isNaming = (node: ts.Node, name: string): boolean =>
  (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) ||
  ts.forEachChild(node, (child) => isNaming(child, name)) === true;

const isCopying = (node: ts.Node, name: string): boolean => {
  if (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) {
    const parent = getOutermostCast(node).parent;
    return !(isMemberAccess(parent) && getKey(parent) === "length");
  }
  return ts.forEachChild(node, (child) => isCopying(child, name)) === true;
};

const isPushMethod = (node: ts.Expression) =>
  isMemberAccess(node) && PUSHING_METHODS.has(getKey(node) ?? "");

const isPlainLiteral = (node: ts.Expression) => {
  const list = skipCasts(node);
  return ts.isArrayLiteralExpression(list) && !list.elements.some(ts.isSpreadElement);
};

const findIndirectPush = (node: ts.Node): IndirectPush | undefined => {
  const method = ts.isCallExpression(node) ? skipCasts(node.expression) : undefined;
  if (!ts.isCallExpression(node) || method === undefined || !isMemberAccess(method)) {
    return undefined;
  }
  const key = getKey(method);
  const isReflected = key === "apply" && method.expression.getText() === "Reflect";
  const given = isReflected ? node.arguments.slice(1) : node.arguments;
  if ((key !== "call" && key !== "apply") || given.length === 0) return undefined;
  const pusher = isReflected ? node.arguments[0] : method.expression;
  if (!isPushMethod(skipCasts(pusher))) return undefined;
  return {
    pusher,
    list: given[0],
    added: key === "call" ? given.slice(1) : given.slice(1, 2),
    isAdding: key === "call" || (given.length > 1 && isPlainLiteral(given[1])),
  };
};

const findPushedName = (node: ts.Node) => {
  const indirect = findIndirectPush(node);
  if (indirect !== undefined) {
    const pushed = skipCasts(indirect.list);
    return indirect.isAdding &&
      ts.isIdentifier(pushed) &&
      !indirect.added.some((value) => isCopying(value, pushed.text))
      ? pushed.text
      : undefined;
  }
  const isSetting =
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  const access = isSetting ? node.left : ts.isCallExpression(node) ? node.expression : undefined;
  if (access === undefined || !isMemberAccess(access)) return undefined;
  const list = skipCasts(access.expression);
  if (!ts.isIdentifier(list)) return undefined;
  const isAdding = isSetting
    ? ts.isElementAccessExpression(access) &&
      access.argumentExpression.getText() === `${list.text}.length`
    : PUSHING_METHODS.has(getKey(access) ?? "");
  const added = isSetting ? [node.right] : ts.isCallExpression(node) ? node.arguments : [];
  return isAdding && !added.some((value) => isCopying(value, list.text)) ? list.text : undefined;
};

const isExit = (node: ts.Node) =>
  ts.isReturnStatement(node) || ts.isThrowStatement(node) || ts.isBreakOrContinueStatement(node);

const hasExitBefore = (node: ts.Node, end: number): boolean =>
  node.pos < end &&
  (isExit(node) ||
    (!(ts.isFunctionLike(node) && node.end < end) &&
      ts.forEachChild(node, (child) => hasExitBefore(child, end)) === true));

const isAboutParameters = (test: ts.Node, code: ts.SignatureDeclaration): boolean => {
  if (ts.isIdentifier(test)) {
    return code.parameters.some(
      (parameter) => ts.isIdentifier(parameter.name) && parameter.name.text === test.text,
    );
  }
  return ts.forEachChild(test, (child) => !isAboutParameters(child, code)) !== true;
};

const isAlwaysRun = (node: ts.Node, code: ts.SignatureDeclaration): boolean => {
  const outer = node.parent;
  if (outer === code) return true;
  if (ts.isArrowFunction(outer)) {
    const call = outer.parent;
    return (
      ts.isCallExpression(call) &&
      isMemberAccess(call.expression) &&
      CALLBACK_PARAMETERS.has(getKey(call.expression) ?? "") &&
      isPlainLiteral(call.expression.expression) &&
      isAlwaysRun(call, code)
    );
  }
  const isRun =
    ts.isBlock(outer) ||
    ts.isExpressionStatement(outer) ||
    (ts.isTryStatement(outer) && outer.tryBlock === node) ||
    (ts.isForOfStatement(outer) && isPlainLiteral(outer.expression)) ||
    (ts.isIfStatement(outer) && isAboutParameters(outer.expression, code));
  return isRun && isAlwaysRun(outer, code);
};

/** Lists the names of the lists that a function pushes to whatever the state holds. */
export const listPushed = (code: ts.Node) => {
  const names: string[] = [];
  if (!ts.isFunctionLike(code)) return names;
  const aliases = new Map<string, string>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const source = skipCasts(node.initializer);
      if (ts.isIdentifier(source)) aliases.set(node.name.text, source.text);
    }
    const name = findPushedName(node);
    if (name !== undefined && isAlwaysRun(node, code) && !hasExitBefore(code, node.pos)) {
      names.push(aliases.get(name) ?? name);
    }
    ts.forEachChild(node, visit);
  };
  visit(code);
  return names;
};

const isPushedByMethod = (node: ts.Identifier) => {
  const list = getOutermostCast(node);
  const call = list.parent;
  return ts.isExpressionStatement(call.parent) && findIndirectPush(call)?.list === list;
};

const isPushedDirectly = (node: ts.Identifier) => isPushed(node) || isPushedByMethod(node);

const isAliasPushed = (node: ts.Identifier) => {
  const declaration = getOutermostCast(node).parent;
  if (!ts.isVariableDeclaration(declaration) || !isConst(declaration)) return false;
  const alias = declaration.name;
  if (!ts.isIdentifier(alias) || alias === node) return false;
  const isOnlyPushed = (part: ts.Node): boolean =>
    ts.isIdentifier(part) && part.text === alias.text && !isPropertyName(part)
      ? part === alias || isPushedDirectly(part)
      : ts.forEachChild(part, (child) => !isOnlyPushed(child)) !== true;
  return isOnlyPushed(node.getSourceFile());
};

const isPushedSomehow = (node: ts.Identifier) => isPushedDirectly(node) || isAliasPushed(node);

/** Lists the names of the lists that a function pushes to anywhere, also in the functions that it holds. */
export const listPushedAnywhere = (code: ts.Node) => {
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && isPushedSomehow(node)) names.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(code);
  return names;
};

/** Whether the code only pushes to a list of this name, so that nothing depends on what it holds. */
export const isOnlyPushedTo = (node: ts.Node, name: string): boolean => {
  if (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) {
    return (
      (ts.isVariableDeclaration(node.parent) && node.parent.name === node) || isPushedSomehow(node)
    );
  }
  return ts.forEachChild(node, (child) => !isOnlyPushedTo(child, name)) !== true;
};

const isBlindTo = (callback: ts.Expression | undefined, seen: number) =>
  callback !== undefined &&
  (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
  callback.parameters.length <= seen &&
  callback.parameters.every((parameter) => parameter.dotDotDotToken === undefined) &&
  !isNaming(callback, "arguments");

const isKeepingCall = (call: ts.CallExpression, key: string): boolean => {
  if (LIST_RETURNING.has(key)) return isKeeping(getOutermostCast(call));
  const seen = CALLBACK_PARAMETERS.get(key);
  return seen === undefined || isBlindTo(call.arguments[0], seen);
};

const isKeepingAccess = (access: MemberAccess): boolean => {
  const key = getKey(access);
  const value = getOutermostCast(access);
  if (key === "length") return !isInTarget(value);
  const user = value.parent;
  if (findIndirectPush(isMemberAccess(user) ? user.parent : user)?.pusher === value) return true;
  const call = ts.isCallExpression(user) && user.expression === value ? user : undefined;
  if (key === undefined || /^\d+$/.test(key)) return call === undefined;
  return call !== undefined && KEEPING_METHODS.has(key) && isKeepingCall(call, key);
};

const isKeeping = (value: ts.Node): boolean => {
  const parent = value.parent;
  return (
    ts.isExpressionStatement(parent) ||
    (ts.isForOfStatement(parent) && parent.expression === value) ||
    findIndirectPush(parent)?.list === value ||
    (isMemberAccess(parent) && parent.expression === value && isKeepingAccess(parent))
  );
};

/** Whether each name that the code uses, other than the names of fields, passes a test. */
export const isEachName = (node: ts.Node, isAllowed: (name: string) => boolean): boolean => {
  if (ts.isIdentifier(node)) return isPropertyName(node) || isAllowed(node.text);
  return ts.forEachChild(node, (child) => !isEachName(child, isAllowed)) !== true;
};

/** Whether no use of a list's name can make the list shorter, and no throw can keep it from growing. */
export const isNeverStopped = (node: ts.Node, name: string): boolean => {
  if (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) {
    const isDeclaring = ts.isVariableDeclaration(node.parent) && node.parent.name === node;
    return isDeclaring || isAliasPushed(node) || isKeeping(getOutermostCast(node));
  }
  if (ts.isThrowStatement(node)) return false;
  return ts.forEachChild(node, (child) => !isNeverStopped(child, name)) !== true;
};
